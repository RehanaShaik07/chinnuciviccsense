const IssueReport = require('../models/IssueReport');
const fs = require('fs');
const path = require('path');
const webpush = require('web-push');

// Function to send push notification (placeholder - needs subscription storage)
const sendPushNotification = (title, body) => {
  console.log('Push notification:', title, body);
};

// Create issue report
exports.createIssueReport = async (req, res) => {
  try {
    const { title, description, location, image, latitude, longitude, isLiveDetection, tokenId, priority, isEmergency, emergencyPriority } = req.body;
    let { issueType } = req.body;

    if (!description || !location || typeof location === 'string' && !location.trim()) {
      return res.status(400).json({ success: false, message: 'Please provide description and location' });
    }

    // Validate and normalize issueType from frontend AI (all 8 schema types supported)
    const validTypes = ['garbage', 'pothole', 'road_crack', 'streetlight', 'water_leak', 'open_drain', 'damaged_road', 'other'];
    if (!validTypes.includes(issueType)) {
      issueType = 'other';
    }

    // Priority from emergency/form or sensible default
    const validPriorities = ['low', 'medium', 'high', 'critical'];
    const resolvedPriority = (isEmergency === 'true' || isEmergency === true)
      ? (validPriorities.includes(emergencyPriority) ? emergencyPriority : 'critical')
      : (validPriorities.includes(priority) ? priority : 'medium');

    const shortCodes = {
      garbage: 'GRB', pothole: 'PTH', water_leak: 'WTR', streetlight: 'STL',
      damaged_road: 'DRD', road_crack: 'RCK', open_drain: 'DRN', other: 'CIV'
    };
    const now = new Date();
    const generatedTokenId = tokenId || `CS-${shortCodes[issueType] || 'CIV'}-${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;

    let locationObj = location;
    if (location && typeof location === 'string') {
      try { locationObj = JSON.parse(location); } catch (e) { locationObj = {}; }
    }

    if (latitude) locationObj.latitude = parseFloat(latitude);
    if (longitude) locationObj.longitude = parseFloat(longitude);

    // Ensure all location requirements have some string if empty
    ['streetName', 'area', 'city', 'district', 'state', 'municipality'].forEach(field => {
      if (!locationObj[field]) locationObj[field] = 'Unknown';
    });

    // Handle image sources
    let imageField = null;
    if (req.file) {
      const filename = req.file.filename;
      const host = req.get('host');
      const protocol = req.protocol;
      imageField = `${protocol}://${host}/uploads/${filename}`;
    } else if (image && typeof image === 'string') {
      if (image.startsWith('data:')) {
        const matches = image.match(/^data:(.+);base64,(.+)$/);
        if (matches) {
          const mime = matches[1];
          const ext = mime.split('/')[1] || 'jpg';
          const base64Data = matches[2];
          const buffer = Buffer.from(base64Data, 'base64');
          const uploadsDir = path.join(__dirname, '..', 'uploads');
          if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir);
          const filename = `issue_${Date.now()}.${ext}`;
          const filePath = path.join(uploadsDir, filename);
          fs.writeFileSync(filePath, buffer);
          const host = req.get('host');
          const protocol = req.protocol;
          imageField = `${protocol}://${host}/uploads/${filename}`;
        }
      } else {
        imageField = image;
      }
    }

    let reportedBy = req.user ? req.user.id : null;
    if (req.body.isAdminReport && !reportedBy) {
      // If admin report but req.user.id is missing (e.g. using a different token structure)
      // Find the first admin user or handle it
      const adminUser = await require('../models/User').findOne({ role: 'admin' });
      if (adminUser) reportedBy = adminUser._id;
    }

    const aiRoute = require('../routes/aiRoute');
    const { routeToDepartment } = require('../utils/departmentRouter');
    const deptInfo = routeToDepartment(issueType);
    const sevInfo = aiRoute.localSeverityFallback({
      issueType,
      description,
      votes: 0
    });
    const finalPriority = (isEmergency === 'true' || isEmergency === true)
      ? resolvedPriority
      : (validPriorities.includes(priority) ? priority : sevInfo.priority);
    const slaDueAt = new Date(Date.now() + sevInfo.recommendedSlaHours * 60 * 60 * 1000);

    const issueReport = new IssueReport({
      reportedBy: reportedBy,
      issueType,
      title: (title && title.trim()) ? title.trim() : `${issueType.replace(/_/g, ' ')} issue`,
      tokenId: generatedTokenId,
      priority: finalPriority,
      severityScore: sevInfo.severityScore,
      slaDueAt,
      department: deptInfo.department,
      departmentCode: deptInfo.departmentCode,
      description,
      location: locationObj,
      image: imageField,
      isLiveDetection: isLiveDetection === 'true' || isLiveDetection === true || false
    });

    await issueReport.save();

    // GAMIFICATION: Award points for reporting an issue
    if (reportedBy && require('mongoose').Types.ObjectId.isValid(reportedBy)) {
      const User = require('../models/User');
      const user = await User.findById(reportedBy);
      if (user) {
        user.points += 25;
        
        // Basic Badge Logic
        if (user.points >= 25 && !user.badges.includes('First Reporter')) {
          user.badges.push('First Reporter');
        }
        if (user.points >= 50 && !user.badges.includes('Civic Hero')) {
          user.badges.push('Civic Hero');
        }
        if (user.points >= 200 && !user.badges.includes('Eco Warrior')) {
          user.badges.push('Eco Warrior');
        }
        
        await user.save();
      }
    }

    if (req.io) {
      req.io.emit('new_issue', issueReport);
    }

    sendPushNotification('New Issue Reported', `Token ${generatedTokenId}: New ${issueType} issue reported in ${locationObj.city || 'Unknown'}`);

    res.status(201).json({
      success: true,
      message: `Issue reported successfully! Token ${generatedTokenId} raised (+25 Points!)`,
      tokenId: generatedTokenId,
      data: issueReport
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Add progress image (Admin only)
exports.addProgressImage = async (req, res) => {
  try {
    if (!req.user.role || req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin access only' });
    }

    const { status, comments } = req.body;
    const issue = await IssueReport.findById(req.params.id);

    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found' });
    }

    let imageField = null;
    if (req.file) {
      const filename = req.file.filename;
      const host = req.get('host');
      const protocol = req.protocol;
      imageField = `${protocol}://${host}/uploads/${filename}`;
    }

    if (!imageField) {
      return res.status(400).json({ success: false, message: 'Image upload required' });
    }

    issue.progressImages.push({
      status,
      image: imageField,
      comments,
      timestamp: new Date()
    });

    issue.status = status; // Update current status
    issue.updatedAt = new Date();
    await issue.save();

    if (req.io) {
      req.io.emit('issue_updated', issue);
    }

    sendPushNotification('Progress Update', `Progress image added for issue ${issue._id}: ${status}`);

    res.status(200).json({
      success: true,
      message: 'Progress image added',
      data: issue
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get all issues (Admin)
exports.getAllIssues = async (req, res) => {
  try {
    const issues = await IssueReport.find()
      .populate('reportedBy', 'name email phone')
      .populate('assignedTo', 'name email')
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: issues.length,
      data: issues
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get user's issues
exports.getUserIssues = async (req, res) => {
  try {
    const issues = await IssueReport.find({ reportedBy: req.user.id })
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: issues.length,
      data: issues
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get issue by ID
exports.getIssueById = async (req, res) => {
  try {
    const issue = await IssueReport.findById(req.params.id)
      .populate('reportedBy', 'name email phone')
      .populate('assignedTo', 'name email');

    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found' });
    }

    res.status(200).json({
      success: true,
      data: issue
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Update issue (Admin only - can change status and priority)
exports.updateIssue = async (req, res) => {
  try {
    const { status, priority, assignedTo, comments } = req.body;
    const issue = await IssueReport.findById(req.params.id);

    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found' });
    }

    if (status) issue.status = status;
    if (priority) issue.priority = priority;
    if (assignedTo) issue.assignedTo = assignedTo;
    if (comments) issue.comments = comments;
    if (status === 'resolved') issue.resolutionDate = new Date();

    issue.updatedAt = new Date();
    await issue.save();

    if (req.io) {
      req.io.emit('issue_updated', issue);
    }

    sendPushNotification('Issue Updated', `Issue ${issue._id} status changed to ${status}`);

    res.status(200).json({
      success: true,
      message: 'Issue updated successfully',
      data: issue
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get issues statistics (Admin)
exports.getStatistics = async (req, res) => {
  try {
    const totalIssues = await IssueReport.countDocuments();
    const resolvedIssues = await IssueReport.countDocuments({ status: 'resolved' });
    const inProgressIssues = await IssueReport.countDocuments({ status: 'in_progress' });
    const reportedIssues = await IssueReport.countDocuments({ status: 'reported' });
    const rejectedIssues = await IssueReport.countDocuments({ status: 'rejected' });

    const issuesByType = await IssueReport.aggregate([
      {
        $group: {
          _id: '$issueType',
          count: { $sum: 1 }
        }
      }
    ]);

    const issuesByLocation = await IssueReport.aggregate([
      {
        $group: {
          _id: '$location.city',
          count: { $sum: 1 }
        }
      }
    ]);

    res.status(200).json({
      success: true,
      data: {
        totalIssues,
        resolvedIssues,
        inProgressIssues,
        reportedIssues,
        rejectedIssues,
        issuesByType,
        issuesByLocation
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Upvote an Issue
exports.upvoteIssue = async (req, res) => {
  try {
    const issue = await IssueReport.findById(req.params.id);
    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found' });
    }

    const userId = req.user.id;

    // Check if user already upvoted
    const hasUpvoted = issue.upvotedBy.includes(userId);

    if (hasUpvoted) {
      // Remove upvote
      issue.upvotedBy = issue.upvotedBy.filter(id => id.toString() !== userId.toString());
      issue.votes -= 1;
    } else {
      // Add upvote
      issue.upvotedBy.push(userId);
      issue.votes += 1;
    }

    await issue.save();

    if (req.io) {
      req.io.emit('issue_updated', issue);
    }

    res.status(200).json({
      success: true,
      message: hasUpvoted ? 'Upvote removed' : 'Upvote added',
      data: issue
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ML Predictive Analytics endpoint (complaints + weather + demographics)
exports.getPredictiveAnalytics = async (req, res) => {
  try {
    const aiRoute = require('../routes/aiRoute');
    const issues = await IssueReport.find()
      .select('issueType location priority status createdAt')
      .lean();

    const weather = {
      rainfallMm: req.query.rainfallMm != null ? Number(req.query.rainfallMm) : undefined,
      temperatureC: req.query.temperatureC != null ? Number(req.query.temperatureC) : undefined,
      season: req.query.season || undefined
    };
    const demographics = {
      densityFactor: req.query.densityFactor != null ? Number(req.query.densityFactor) : 1.15
    };
    const payload = {
      issues,
      weather,
      demographics,
      windowDays: req.query.windowDays ? Number(req.query.windowDays) : 30
    };

    try {
      const proxied = await aiRoute.postJson(`${aiRoute.AI_SERVER_URL}/ai/predict`, payload, 4500);
      return res.status(proxied.status).json({ ...proxied.data, proxiedViaFlask: true });
    } catch (proxyErr) {
      return res.status(200).json({ ...aiRoute.localPredictFallback(payload), proxiedViaFlask: false });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Helper: Haversine distance in meters
function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// POST /api/issues/check-duplicate — Detect nearby duplicate open issues (GPS radius)
exports.checkDuplicateIssues = async (req, res) => {
  try {
    const lat = Number(req.body.latitude);
    const lon = Number(req.body.longitude);
    const issueType = String(req.body.issueType || '').trim().toLowerCase();
    const radiusMeters = Math.min(2000, Math.max(25, Number(req.body.radiusMeters || 250)));

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return res.status(400).json({ success: false, message: 'Valid latitude and longitude are required' });
    }

    const filter = { status: { $in: ['reported', 'in_progress'] } };
    if (issueType && issueType !== 'all') filter.issueType = issueType;

    const candidates = await IssueReport.find(filter)
      .select('tokenId issueType title status priority votes location createdAt image')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const duplicates = candidates
      .filter((c) => c.location && Number.isFinite(c.location.latitude) && Number.isFinite(c.location.longitude))
      .map((c) => ({
        ...c,
        distanceMeters: Math.round(haversineMeters(lat, lon, c.location.latitude, c.location.longitude))
      }))
      .filter((c) => c.distanceMeters <= radiusMeters)
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, 5);

    res.status(200).json({
      success: true,
      hasDuplicates: duplicates.length > 0,
      radiusMeters,
      count: duplicates.length,
      duplicates
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/issues/:id/comments — List issue comment thread
exports.getIssueComments = async (req, res) => {
  try {
    const issue = await IssueReport.findById(req.params.id).select('commentThread tokenId').lean();
    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found' });
    }
    res.status(200).json({ success: true, data: issue.commentThread || [] });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/issues/:id/comments — Add message to Citizen <-> Admin thread
exports.addIssueComment = async (req, res) => {
  try {
    const text = String(req.body.text || '').trim();
    if (!text) {
      return res.status(400).json({ success: false, message: 'Comment text is required' });
    }
    if (text.length > 1000) {
      return res.status(400).json({ success: false, message: 'Comment cannot exceed 1000 characters' });
    }
    const issue = await IssueReport.findById(req.params.id);
    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found' });
    }

    const authorRole = req.user && req.user.role === 'admin' ? 'admin' : 'citizen';
    let authorName = req.body.authorName || (authorRole === 'admin' ? 'Municipal Admin' : 'Citizen');
    if (req.user && req.user.id && require('mongoose').Types.ObjectId.isValid(req.user.id)) {
      const User = require('../models/User');
      const u = await User.findById(req.user.id).select('name').lean();
      if (u && u.name) authorName = u.name;
    }

    const entry = {
      authorId: req.user ? req.user.id : null,
      authorName,
      authorRole,
      text,
      createdAt: new Date()
    };
    issue.commentThread.push(entry);
    issue.updatedAt = new Date();
    await issue.save();

    const savedEntry = issue.commentThread[issue.commentThread.length - 1];
    if (req.io) {
      req.io.emit('new_comment', { issueId: String(issue._id), tokenId: issue.tokenId, comment: savedEntry });
    }
    res.status(201).json({ success: true, data: savedEntry, thread: issue.commentThread });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/issues/:id/rate — Citizen resolution satisfaction rating (1-5 stars)
exports.rateIssue = async (req, res) => {
  try {
    const score = Number(req.body.score);
    const feedback = String(req.body.feedback || '').trim().slice(0, 500);
    if (!Number.isInteger(score) || score < 1 || score > 5) {
      return res.status(400).json({ success: false, message: 'Rating score must be an integer between 1 and 5' });
    }
    const issue = await IssueReport.findById(req.params.id);
    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found' });
    }
    issue.citizenRating = { score, feedback, ratedAt: new Date() };
    issue.updatedAt = new Date();
    await issue.save();
    if (req.io) {
      req.io.emit('issue_updated', issue);
    }
    res.status(200).json({ success: true, message: 'Thank you for rating the resolution!', data: issue });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/issues/track/:tokenId — Public lookup by CS-... token ID
exports.getIssueByToken = async (req, res) => {
  try {
    const tokenId = String(req.params.tokenId || '').trim();
    if (!tokenId) {
      return res.status(400).json({ success: false, message: 'Token ID is required' });
    }
    const issue = await IssueReport.findOne({ tokenId: new RegExp(`^${tokenId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') })
      .populate('reportedBy', 'name')
      .lean();
    if (!issue) {
      return res.status(404).json({ success: false, message: `No issue found for token ${tokenId}` });
    }
    res.status(200).json({ success: true, data: issue });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/issues/sla-overdue — Admin SLA escalation monitor
exports.getSlaOverdueIssues = async (req, res) => {
  try {
    const slaHours = { open_drain: 24, water_leak: 24, streetlight: 36, pothole: 48, garbage: 48, damaged_road: 72, road_crack: 72, other: 72 };
    const now = Date.now();
    const openIssues = await IssueReport.find({ status: { $in: ['reported', 'in_progress'] } })
      .sort({ createdAt: 1 })
      .lean();

    const overdue = [];
    const dueSoon = [];
    openIssues.forEach((issue) => {
      const hoursLimit = issue.priority === 'critical' ? 12 : (slaHours[issue.issueType] || 48);
      const dueMs = issue.slaDueAt ? new Date(issue.slaDueAt).getTime() : new Date(issue.createdAt).getTime() + hoursLimit * 3600000;
      const diffHours = (dueMs - now) / 3600000;
      if (diffHours < 0) {
        overdue.push({ ...issue, slaDueAt: new Date(dueMs), hoursOverdue: Math.round(Math.abs(diffHours)) });
      } else if (diffHours <= 12) {
        dueSoon.push({ ...issue, slaDueAt: new Date(dueMs), hoursRemaining: Math.max(1, Math.round(diffHours)) });
      }
    });

    res.status(200).json({
      success: true,
      summary: { totalOpen: openIssues.length, overdueCount: overdue.length, dueSoonCount: dueSoon.length },
      overdue,
      dueSoon
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/issues/export/csv — Admin CSV export of all issues
exports.exportIssuesCsv = async (req, res) => {
  try {
    const statusFilter = req.query.status && req.query.status !== 'all' ? { status: req.query.status } : {};
    const issues = await IssueReport.find(statusFilter)
      .populate('reportedBy', 'name email')
      .sort({ createdAt: -1 })
      .lean();

    const csvEscape = (v) => {
      const s = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
      return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const headers = [
      'Token ID', 'Issue Type', 'Title', 'Status', 'Priority', 'Severity Score',
      'Votes', 'Rating', 'Reporter', 'Street', 'Area', 'City', 'Latitude', 'Longitude',
      'Created At', 'SLA Due At'
    ];
    const rows = issues.map((i) => [
      i.tokenId || i._id,
      i.issueType,
      i.title,
      i.status,
      i.priority,
      i.severityScore ?? '',
      i.votes ?? 0,
      i.citizenRating?.score ?? '',
      i.reportedBy?.name || 'Citizen',
      i.location?.streetName || '',
      i.location?.area || '',
      i.location?.city || '',
      i.location?.latitude ?? '',
      i.location?.longitude ?? '',
      i.createdAt ? new Date(i.createdAt).toISOString() : '',
      i.slaDueAt ? new Date(i.slaDueAt).toISOString() : ''
    ].map(csvEscape).join(','));

    const csv = [headers.join(','), ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="civicsense-issues.csv"');
    res.status(200).send(csv);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/issues/:id/reopen — Citizen reopens/escalates a resolved or rejected issue
exports.reopenIssue = async (req, res) => {
  try {
    const reason = String(req.body.reason || '').trim().slice(0, 500);
    if (!reason) {
      return res.status(400).json({ success: false, message: 'Please provide a reason for reopening this issue' });
    }
    const issue = await IssueReport.findById(req.params.id);
    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found' });
    }
    if (!['resolved', 'rejected'].includes(issue.status)) {
      return res.status(400).json({ success: false, message: 'Only resolved or rejected issues can be reopened' });
    }

    issue.status = 'reported';
    issue.priority = issue.priority === 'critical' ? 'critical' : 'high';
    issue.reopenCount = (issue.reopenCount || 0) + 1;
    issue.reopenReason = reason;
    issue.resolutionDate = null;
    issue.updatedAt = new Date();
    issue.commentThread.push({
      authorId: req.user ? req.user.id : null,
      authorName: req.body.authorName || 'Citizen',
      authorRole: 'citizen',
      text: `[REOPENED #${issue.reopenCount}] ${reason}`,
      createdAt: new Date()
    });
    await issue.save();

    if (req.io) {
      req.io.emit('issue_updated', issue);
    }
    res.status(200).json({ success: true, message: 'Issue reopened and escalated to High priority.', data: issue });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/issues/bulk-update — Admin bulk status/priority update
exports.bulkUpdateIssues = async (req, res) => {
  try {
    const { issueIds, status, priority } = req.body;
    if (!Array.isArray(issueIds) || issueIds.length === 0) {
      return res.status(400).json({ success: false, message: 'issueIds array is required' });
    }
    const update = { updatedAt: new Date() };
    const validStatuses = ['reported', 'in_progress', 'resolved', 'rejected'];
    const validPriorities = ['low', 'medium', 'high', 'critical'];
    if (status && validStatuses.includes(status)) {
      update.status = status;
      if (status === 'resolved') update.resolutionDate = new Date();
    }
    if (priority && validPriorities.includes(priority)) {
      update.priority = priority;
    }
    if (!update.status && !update.priority) {
      return res.status(400).json({ success: false, message: 'Provide a valid status or priority to update' });
    }

    const result = await IssueReport.updateMany({ _id: { $in: issueIds } }, { $set: update });
    if (req.io) {
      req.io.emit('bulk_updated', { issueIds, update });
    }
    res.status(200).json({
      success: true,
      modifiedCount: result.modifiedCount ?? result.nModified ?? 0,
      message: `Updated ${result.modifiedCount ?? result.nModified ?? 0} issues`
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/issues/departments/summary — Municipal department workload summary (Admin)
exports.getDepartmentSummary = async (req, res) => {
  try {
    const { routeToDepartment } = require('../utils/departmentRouter');
    const issues = await IssueReport.find().select('issueType status department departmentCode citizenRating').lean();
    const map = {};
    issues.forEach((i) => {
      const d = routeToDepartment(i.issueType);
      const key = i.departmentCode || d.departmentCode;
      if (!map[key]) {
        map[key] = {
          departmentCode: key,
          department: i.department || d.department,
          teamLead: d.teamLead,
          total: 0,
          open: 0,
          resolved: 0,
          ratingsSum: 0,
          ratingsCount: 0
        };
      }
      map[key].total += 1;
      if (i.status === 'resolved') map[key].resolved += 1;
      else if (i.status === 'reported' || i.status === 'in_progress') map[key].open += 1;
      if (i.citizenRating && i.citizenRating.score) {
        map[key].ratingsSum += i.citizenRating.score;
        map[key].ratingsCount += 1;
      }
    });

    const summary = Object.values(map).map((d) => ({
      departmentCode: d.departmentCode,
      department: d.department,
      teamLead: d.teamLead,
      total: d.total,
      open: d.open,
      resolved: d.resolved,
      resolutionRate: d.total > 0 ? Math.round((d.resolved / d.total) * 100) : 0,
      avgRating: d.ratingsCount > 0 ? Number((d.ratingsSum / d.ratingsCount).toFixed(1)) : null
    })).sort((a, b) => b.open - a.open);

    res.status(200).json({ success: true, data: summary });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/issues/transparency-stats — Public non-PII civic governance KPIs
exports.getTransparencyStats = async (req, res) => {
  try {
    const total = await IssueReport.countDocuments();
    const resolved = await IssueReport.countDocuments({ status: 'resolved' });
    const inProgress = await IssueReport.countDocuments({ status: 'in_progress' });
    const reported = await IssueReport.countDocuments({ status: 'reported' });
    const ratedAgg = await IssueReport.aggregate([
      { $match: { 'citizenRating.score': { $ne: null } } },
      { $group: { _id: null, avg: { $avg: '$citizenRating.score' }, count: { $sum: 1 } } }
    ]);
    const wardAgg = await IssueReport.aggregate([
      {
        $group: {
          _id: { $ifNull: ['$location.area', '$location.city'] },
          total: { $sum: 1 },
          resolved: { $sum: { $cond: [{ $eq: ['$status', 'resolved'] }, 1, 0] } }
        }
      },
      { $sort: { total: -1 } },
      { $limit: 10 }
    ]);

    res.status(200).json({
      success: true,
      data: {
        total,
        resolved,
        inProgress,
        reported,
        resolutionRate: total > 0 ? Math.round((resolved / total) * 100) : 0,
        avgCitizenRating: ratedAgg[0] ? Number(ratedAgg[0].avg.toFixed(1)) : null,
        ratedCount: ratedAgg[0] ? ratedAgg[0].count : 0,
        wards: wardAgg.map((w) => ({
          area: w._id || 'City Ward',
          total: w.total,
          resolved: w.resolved
        }))
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

