// Registration now uses the shared login page. Only expose the public
// configuration if the page has already loaded config.js.
(() => {
  const config = window.NISM_APP_CONFIG;
  if (config?.supabaseAnonKey?.startsWith('sb_publishable_') &&
      /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(config.supabaseUrl)) {
    window.SUPABASE_URL = config.supabaseUrl;
    window.SUPABASE_ANON_KEY = config.supabaseAnonKey;
  }
})();
