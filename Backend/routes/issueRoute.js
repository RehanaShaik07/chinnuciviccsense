const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
// multer storage + file validation
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, path.join(__dirname, '..', 'uploads'));
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `issue_${Date.now()}${ext}`);
  }
});

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ext === '.pdf' || !file.mimetype || !file.mimetype.startsWith('image/')) {
    const err = new Error('Only image files are allowed');
    err.statusCode = 400;
    return cb(err, false);
  }
  cb(null, true);
};

const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 }, fileFilter });

const handleUpload = (req, res, next) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      return res.status(err.statusCode || 400).json({
        success: false,
        message: err.message || 'Invalid file upload'
      });
    }
    next();
  });
};

const {
  createIssueReport,
  getAllIssues,
  getUserIssues,
  getIssueById,
  getIssueByToken,
  updateIssue,
  getStatistics,
  getPredictiveAnalytics,
  checkDuplicateIssues,
  getIssueComments,
  addIssueComment,
  rateIssue,
  reopenIssue,
  bulkUpdateIssues,
  getDepartmentSummary,
  getTransparencyStats,
  getSlaOverdueIssues,
  exportIssuesCsv,
  addProgressImage,
  upvoteIssue
} = require('../controllers/issueController');
const { protect, authorize } = require('../middleware/auth');

// User & analytics routes (must come before /:id)
router.post('/', protect, handleUpload, createIssueReport); // Create issue (accept file field `image`)
router.post('/check-duplicate', protect, checkDuplicateIssues); // Detect nearby duplicate issues
router.post('/bulk-update', protect, authorize('admin'), bulkUpdateIssues); // Admin bulk status/priority update
router.get('/user/my-issues', protect, getUserIssues); // Get user's issues
router.get('/stats/dashboard', protect, authorize('admin'), getStatistics); // Get statistics
router.get('/departments/summary', protect, authorize('admin'), getDepartmentSummary); // Department workload summary
router.get('/transparency-stats', getTransparencyStats); // Public aggregated transparency KPIs
router.get('/predictive-analytics', protect, getPredictiveAnalytics); // ML predictive analytics
router.get('/sla-overdue', protect, authorize('admin'), getSlaOverdueIssues); // SLA escalation monitor
router.get('/export/csv', protect, authorize('admin'), exportIssuesCsv); // Export issues CSV
router.get('/track/:tokenId', getIssueByToken); // Public lookup by CS-... token ID

// Public & interactive issue routes
router.get('/:id/comments', protect, getIssueComments); // Comment thread list
router.post('/:id/comments', protect, addIssueComment); // Post comment (Citizen <-> Admin)
router.post('/:id/rate', protect, rateIssue); // Citizen resolution rating (1-5 stars)
router.post('/:id/reopen', protect, reopenIssue); // Reopen resolved/rejected issue
router.get('/:id', getIssueById); // Get issue by ID
router.post('/:id/upvote', protect, upvoteIssue); // Upvote issue

// Community & Admin issues list (allow authenticated citizens & admins)
router.get('/', protect, getAllIssues); // Get all issues for community feed & admin
router.put('/:id', protect, authorize('admin'), updateIssue); // Update issue
router.post('/:id/progress', protect, authorize('admin'), handleUpload, addProgressImage); // Add progress image

module.exports = router;
