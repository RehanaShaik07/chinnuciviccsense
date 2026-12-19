/**
 * Smart Municipal Department Auto-Router
 * Maps civic issue types to the responsible municipal department, code, and default SLA hours.
 */

const DEPARTMENT_MAP = {
  garbage: {
    department: 'Sanitation & Waste Management',
    departmentCode: 'SAN',
    teamLead: 'Sanitation Inspector',
    slaHours: 48
  },
  pothole: {
    department: 'Roads & Civil Engineering',
    departmentCode: 'RDE',
    teamLead: 'Assistant Engineer (Roads)',
    slaHours: 48
  },
  damaged_road: {
    department: 'Roads & Civil Engineering',
    departmentCode: 'RDE',
    teamLead: 'Executive Engineer (Roads)',
    slaHours: 72
  },
  road_crack: {
    department: 'Roads & Civil Engineering',
    departmentCode: 'RDE',
    teamLead: 'Junior Engineer (Roads)',
    slaHours: 72
  },
  streetlight: {
    department: 'Electrical & Streetlighting',
    departmentCode: 'ELC',
    teamLead: 'Electrical Supervisor',
    slaHours: 36
  },
  water_leak: {
    department: 'Water Supply & Distribution',
    departmentCode: 'WTR',
    teamLead: 'Water Works Engineer',
    slaHours: 24
  },
  open_drain: {
    department: 'Stormwater & Drainage',
    departmentCode: 'DRN',
    teamLead: 'Drainage Officer',
    slaHours: 24
  },
  other: {
    department: 'General Civic Maintenance',
    departmentCode: 'GEN',
    teamLead: 'Ward Officer',
    slaHours: 72
  }
};

function routeToDepartment(issueType) {
  const key = String(issueType || 'other').toLowerCase().trim();
  return DEPARTMENT_MAP[key] || DEPARTMENT_MAP.other;
}

module.exports = { DEPARTMENT_MAP, routeToDepartment };
