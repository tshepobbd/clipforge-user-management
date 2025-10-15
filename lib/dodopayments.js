const DodoPayments = require("dodopayments");
require("dotenv").config();

// Determine environment and keys
// const isDevelopment =
//   process.env.NODE_ENV === "development" || !process.env.NODE_ENV;
// const bearerToken = isDevelopment
//   ? DODO_API_KEY_TEST
//   : process.env.DODO_API_KEY_LIVE;
// const environment = isDevelopment ? "test_mode" : "live_mode";

const DODO_API_KEY_TEST =
  "-1nHMg2FC3LyymtG.76DRur9OWydVTYWZQwq0baJX1yLkJueUGkTYoeczQne1vDuT"; // # obtained from Dodo Payments Dashboard in test mode
const DODO_API_KEY_LIVE =
  "tL9SMsyjDdMwncND.H8EzRCCkt5a_bcqxPQ7eeRdecnaTP816z4ATfZRyBpZnpE8B"; // # obtained from Dodo Payments Dashboard in live mode
const DODO_PAYMENTS_WEBHOOK_KEY = "whsec_3wbuInBZdIwotPp+Uu68WjmZx02K7kgT"; // # obtained from Dodo Payments Dashboard

// Initialize Dodo Payments client
const dodopayments = new DodoPayments({
  bearerToken: DODO_API_KEY_TEST,
  environment: "test_mode",
});

// Export using CommonJS syntax
module.exports = {
  dodopayments,
  DODO_PAYMENTS_WEBHOOK_KEY: process.env.DODO_PAYMENTS_WEBHOOK_KEY,
};
