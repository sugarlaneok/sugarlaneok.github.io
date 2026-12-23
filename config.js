// Fill these in during setup (see README.md). Leave API_URL empty to run the page in local test mode.
window.SUGAR_LANE_CONFIG = {
  // Google Apps Script web app URL (ends in /exec)
  API_URL: 'https://script.google.com/macros/s/AKfycbxUNt7tEisndyNEL6BSPCMVSe-BbPwDNdKaOoyEwHUmU59QCnM7MVy23v2j36XuF07w/exec',
  // From developer.squareup.com > your app > Credentials. Must match the environment the script uses.
  SQUARE_ENV: 'production', // 'sandbox' for testing, 'production' for real orders
  SQUARE_APP_ID: 'sq0idp-7lH48uRppMEqfOriJTFetw',
  SQUARE_LOCATION_ID: 'LMM5EW07JAZVG', // Sugar Lane, Norman
  // The custom order form on /book/: 'on' = our own form (order-form.js), 'test' = our own form only on /book/?form=new, Tally for everyone else.
  ORDER_FORM: 'test',
  // Backup custom order form (Tally)
  CUSTOM_FORM_URL: 'https://tally.so/r/Npe75j'
};
