export const RAILWAY_COOKIE_DOMAINS = ['railway.com', 'railway.app'];

export const RAILWAY_TAB_URL_PATTERNS = [
  'https://railway.com/*',
  'https://*.railway.com/*',
  'https://railway.app/*',
  'https://*.railway.app/*',
];

export const RAILWAY_DASHBOARD_URL = 'https://railway.com/dashboard';
export const RAILWAY_LOGIN_URL = 'https://railway.com/login';

export const RAILWAY_GRAPHQL_ENDPOINTS = [
  'https://backboard.railway.com/graphql/internal',
  'https://backboard.railway.com/graphql/v2',
  'https://backboard.railway.app/graphql/internal',
];

export const STORAGE_KEYS = {
  ACCOUNTS: 'railway_accounts_v1',
  ACTIVE_ACCOUNT_ID: 'railway_active_account_id_v1',
  SETTINGS: 'railway_settings_v1',
};

export const DEFAULT_SETTINGS = {
  redirectToDashboardOnSwitch: true,
  autoSyncBeforeSwitch: true,
  syncLocalStorage: true,
};

export const ACCOUNT_COLORS = [
  '#8B5CF6',
  '#3B82F6',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#06B6D4',
  '#EF4444',
  '#6366F1',
];

export const MSG = {
  GET_STATE: 'GET_STATE',
  SAVE_CURRENT_ACCOUNT: 'SAVE_CURRENT_ACCOUNT',
  SWITCH_ACCOUNT: 'SWITCH_ACCOUNT',
  PREPARE_NEW_ACCOUNT: 'PREPARE_NEW_ACCOUNT',
  CLEAR_CURRENT_SESSION: 'CLEAR_CURRENT_SESSION',
  UPDATE_ACCOUNT_META: 'UPDATE_ACCOUNT_META',
  DELETE_ACCOUNT: 'DELETE_ACCOUNT',
  UPDATE_SETTINGS: 'UPDATE_SETTINGS',
  EXPORT_DATA: 'EXPORT_DATA',
  IMPORT_DATA: 'IMPORT_DATA',
  OPEN_RAILWAY: 'OPEN_RAILWAY',
};
