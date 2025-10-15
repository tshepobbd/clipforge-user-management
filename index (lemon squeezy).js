const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const admin = require("firebase-admin");
const Joi = require("joi");
const axios = require("axios");
const multer = require("multer");

const bodyParser = require("body-parser");
const { Webhook } = require("standardwebhooks");
// import { Webhook } from "standardwebhooks";
//import { dodopayments } from "./lib/dodopayments.js";
const { dodopayments } = require("./lib/dodopayments.js");

const { getVideoDurationInSeconds } = require("get-video-duration");
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const { v4: uuidv4 } = require("uuid");
const { SQSClient, SendMessageCommand } = require("@aws-sdk/client-sqs");
const {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const dotenv = require("dotenv");
const JSZip = require("jszip");
const { Readable } = require("stream");
dotenv.config();

// YouTube API configuration
const YOUTUBE_API_KEY = "AIzaSyCiBbM9mms0rJ6q4VUXylLxwnXJbEKU4MU";
const YOUTUBE_API_BASE_URL = "https://www.googleapis.com/youtube/v3";
const app = express();
const PORT = 3000; // process.env.PORT || 3002;
const crypto = require("crypto");
// Lemon Squeezy API key for checkout creation
const LEMON_SQUEEZY_API_KEY =
  process.env.LEMON_SQUEEZY_API ||
  "eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.eyJhdWQiOiI5NGQ1OWNlZi1kYmI4LTRlYTUtYjE3OC1kMjU0MGZjZDY5MTkiLCJqdGkiOiJjNWRlOTBhZTI2OGZlMmNkMTY3MmFmM2IxY2I3NGM2NzI5ODYwNzVhZmZkNjI2MzQxNzBjZjk1NmZmNDAyMjFjMjJiNmMzZmVmNWNmOWE5MSIsImlhdCI6MTc1NzYwMzQ1Ny44MzYyNzQsIm5iZiI6MTc1NzYwMzQ1Ny44MzYyNzcsImV4cCI6MjA3MzEzNjI1Ny44MjE1MTUsInN1YiI6IjE3MjE2NzciLCJzY29wZXMiOltdfQ.ENpma5YMp64lLC8LVd5fqhoqeEhoi-Jppfr0dyu73eYXP_PSfGKtMDEYnA-I0wANznMJgY3PWLFT6op0y9TnYW4ieE1a2CuHDhnfXTlgLomH0wEHyuKTdUttl_sS9lD_WWe3mhLvXtiaPu3NLXWDl14CHcyHoIss2-nrmoXgtoDRdGBkCx7aGqxx_zUtBYLTwlB5Q9AEAsapYrR1_ycGhJSBvv64G1BxcwoDB12pwtmHcr1wl_5gYJp6RFA5JMVyIRA2EcXiZDj6vV-PrWDh76uluP3whX01HIihG0JPdn2kR6oQv2RRQcBNeu1Hl-f5vPH6ZQVHvmfiuoWaz6Ao4KPDKXqvkNS6Gk_XKm4CmQEl81CLAVNQgyI6Q-kaTSxQiWg-fldpYDKobtRx3SuqwQp4l7nKsPkMSjU6diTcf1olQcCreAbb3EBh3rF71dN375yLgQwObSBxBMdxhLC2_716yEqAcLTA_bWv9ybRGhxLeIPy2iPe63QZa5lqH9v2";

// Lemon Squeezy webhook signing secret
const LEMON_WEBHOOK_SECRET = "tsheponcube";

const DODO_PAYMENTS_WEBHOOK_KEY = "whsec_3wbuInBZdIwotPp+Uu68WjmZx02K7kgT"; // obtained from Dodo Payments Dashboard

console.log(LEMON_WEBHOOK_SECRET);

// Middleware
app.use(helmet());

// CORS configuration for Chrome extensions
app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (like mobile apps or curl requests)
      if (!origin) return callback(null, true);

      // Allow Chrome extension origins
      if (
        origin.startsWith("chrome-extension://") ||
        origin.startsWith("moz-extension://") ||
        origin.startsWith("safari-extension://")
      ) {
        return callback(null, true);
      }

      // Allow localhost for development
      if (origin.includes("localhost") || origin.includes("127.0.0.1")) {
        return callback(null, true);
      }

      // Allow all origins for now (you can restrict this later)
      return callback(null, true);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "x-signature",
      "bypass-tunnel-reminder",
    ],
  })
);

app.delete("/subscription/cancel/:uid", async (req, res) => {
  const { uid } = req.params;

  if (!uid) {
    return res.status(400).json({ error: "UID is required" });
  }

  try {
    const db = admin.firestore();
    const subDocRef = db.collection("Subscriptions").doc(uid);
    const subDoc = await subDocRef.get();

    if (!subDoc.exists) {
      return res
        .status(404)
        .json({ error: "Subscription not found for this UID" });
    }

    const subscriptionId = subDoc.data().subscription_id;

    if (!subscriptionId) {
      return res
        .status(400)
        .json({ error: "Subscription ID missing in Firestore" });
    }

    // Call Lemon Squeezy API to cancel the subscription
    const response = await axios.delete(
      `https://api.lemonsqueezy.com/v1/subscriptions/${subscriptionId}`,
      {
        headers: {
          Authorization: `Bearer ${LEMON_SQUEEZY_API_KEY}`,
          "Content-Type": "application/vnd.api+json",
          Accept: "application/vnd.api+json",
        },
      }
    );

    // Update Firestore doc to reflect cancellation
    await subDocRef.set(
      {
        status: "cancelled",
        status_formatted: "Cancelled",
        cancelled: true,
        active: false,
        ends_at: new Date(), // mark the cancellation time
        updated_at: new Date(),
        cancelled_at: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    res.json({
      message: "Subscription cancelled successfully",
      subscription: response.data.data,
    });
  } catch (error) {
    console.error(
      "❌ Failed to cancel subscription:",
      error.response?.data || error.message
    );
    res.status(500).json({
      error: "Failed to cancel subscription",
      details: error.response?.data || error.message,
    });
  }
});

// Handle webhook routes BEFORE applying JSON parsing
// app.post(
//   "/webhook/lemonsqueezy",
//   express.raw({ type: "application/json" }),
//   async (req, res) => {
//     console.log(
//       "---------------------------------------------------------------🔍 Lemon Squeezy webhook received------------------------------------------------------------------------------------------"
//     );
//     console.log(
//       "--------------------------------------------------------------------------------------------------------------------------------------------------"
//     );
//     try {
//       const signature = req.headers["x-signature"];
//       const body = req.body; // This is now the raw body

//       // Debug logging
//       console.log("🔍 Debug Info:");
//       // console.log("Secret:", LEMON_WEBHOOK_SECRET);
//       // console.log("Body type:", typeof body);
//       // console.log("Body length:", body ? body.length : "undefined");
//       // console.log(
//       //   "Body preview:",
//       //   body ? body.toString().substring(0, 200) : "undefined"
//       // );
//       // console.log("Signature received:", signature);

//       // Verify signature
//       const hmac = crypto.createHmac("sha256", LEMON_WEBHOOK_SECRET);
//       hmac.update(body);
//       const digest = hmac.digest("hex");

//       console.log("Signature calculated:", digest);

//       if (signature !== digest) {
//         console.warn("⚠️ Invalid Lemon Squeezy webhook signature");
//         console.log("Expected:", digest);
//         console.log("Received:", signature);
//         return res.status(400).send("Invalid signature");
//       }

//       // Parse the JSON body after verification
//       const webhookData = JSON.parse(body.toString());

//       const event = webhookData.meta.event_name;
//       const data = webhookData.data.attributes;
//       const customData = data.custom;
//       console.log("Custom Data: ", customData);
//       const db = admin.firestore();

//       // Debug the data structure
//       //console.log("🔍 Event:", event);
//       //console.log("🔍 Data structure:", JSON.stringify(data, null, 2));

//       switch (event) {
//         case "order_created":
//           console.log("📝 Order created:", data.identifier, data.user_email);
//           console.log("Order Created Data: ", data);
//           console.log("📝 Order details:", {
//             orderId: data.identifier,
//             customerEmail: data.user_email,
//             customerName: data.user_name,
//             storeId: data.store_id,
//             customerId: data.customer_id,
//             total: data.total,
//             totalFormatted: data.total_formatted,
//             status: data.status,
//             productName: data.first_order_item?.product_name,
//             variantName: data.first_order_item?.variant_name,
//           });
//           break;

//         case "subscription_created":
//           console.log("✅ Subscription created");
//           console.log("Subscription Created Data: ", data);

//           try {
//             await db
//               .collection("Subscriptions")
//               .doc(data.user_email)
//               .set({
//                 // Subscription details
//                 subscription_id: data.first_subscription_item?.subscription_id,
//                 customer_id: data.customer_id,
//                 order_id: data.order_id,
//                 order_item_id: data.order_item_id,
//                 product_id: data.product_id,
//                 variant_id: data.variant_id,
//                 product_name: data.product_name,
//                 variant_name: data.variant_name,

//                 // Customer details
//                 user_email: data.user_email,
//                 user_name: data.user_name,

//                 // Subscription status
//                 status: data.status,
//                 status_formatted: data.status_formatted,
//                 active: data.status === "active",
//                 cancelled: data.cancelled,

//                 // Payment details
//                 card_brand: data.card_brand,
//                 card_last_four: data.card_last_four,
//                 payment_processor: data.payment_processor,

//                 // Billing details
//                 billing_anchor: data.billing_anchor,
//                 renews_at: data.renews_at ? new Date(data.renews_at) : null,
//                 ends_at: data.ends_at ? new Date(data.ends_at) : null,
//                 trial_ends_at: data.trial_ends_at
//                   ? new Date(data.trial_ends_at)
//                   : null,

//                 // URLs
//                 update_payment_method_url: data.urls?.update_payment_method,
//                 customer_portal_url: data.urls?.customer_portal,
//                 customer_portal_update_subscription_url:
//                   data.urls?.customer_portal_update_subscription,

//                 // Credits and limits
//                 credits: 100, // Starting credits for new subscription
//                 monthly_credits: 100, // Monthly credit allowance

//                 // Timestamps
//                 created_at: new Date(data.created_at),
//                 updated_at: new Date(data.updated_at),
//                 webhook_received_at:
//                   admin.firestore.FieldValue.serverTimestamp(),

//                 // Test mode flag
//                 test_mode: data.test_mode || false,
//               });

//             console.log(
//               `✅ Subscription saved to Firestore for ${data.user_email}`
//             );
//           } catch (error) {
//             console.error("❌ Error saving subscription to Firestore:", error);
//           }
//           break;

//         case "subscription_resumed":
//           console.log("🔑 Subscription resumed:", data.id, data.customer_email);
//           console.log("Subscription Resumed Data: ", data);

//           try {
//             await db
//               .collection("Subscriptions")
//               .doc(data.user_email)
//               .set(
//                 {
//                   // Core subscription status
//                   status: data.status || "active",
//                   status_formatted: data.status_formatted || "Active",
//                   active: true,
//                   cancelled: false,

//                   // Billing anchors and schedule
//                   billing_anchor: data.billing_anchor ?? null,
//                   renews_at: data.renews_at ? new Date(data.renews_at) : null,
//                   ends_at: null, // clear any scheduled end date after resume

//                   // Payment details (if present on payload)
//                   card_brand: data.card_brand ?? null,
//                   card_last_four: data.card_last_four ?? null,
//                   payment_processor: data.payment_processor ?? null,

//                   // URLs for customer management (if present)
//                   update_payment_method_url: data.urls?.update_payment_method,
//                   customer_portal_url: data.urls?.customer_portal,
//                   customer_portal_update_subscription_url:
//                     data.urls?.customer_portal_update_subscription,

//                   // Credits policy: restore monthly allowance on resume
//                   credits: 100,
//                   monthly_credits: 100,
//                   payment_failed: false,

//                   // Timestamps and flags
//                   updated_at: new Date(data.updated_at || Date.now()),
//                   webhook_received_at:
//                     admin.firestore.FieldValue.serverTimestamp(),
//                   test_mode: data.test_mode || false,
//                 },
//                 { merge: true }
//               );

//             console.log(
//               `✅ Subscription resumed in Firestore for ${data.user_email}`
//             );
//           } catch (error) {
//             console.error(
//               "❌ Error resuming subscription in Firestore:",
//               error
//             );
//           }
//           break;

//         case "subscription_paused":
//           console.log("🔑 Subscription paused:", data.id, data.customer_email);
//           console.log("Subscription Paused Data: ", data);

//           try {
//             await db
//               .collection("Subscriptions")
//               .doc(data.user_email)
//               .set(
//                 {
//                   // Status becomes paused; keep subscription considered active for access policy decisions if desired
//                   status: data.status || "paused",
//                   status_formatted: data.status_formatted || "Paused",
//                   active: true,
//                   cancelled: false,

//                   // Pause metadata from Lemon Squeezy
//                   pause_mode: data.pause?.mode ?? null,
//                   pause_resumes_at: data.pause?.resumes_at
//                     ? new Date(data.pause.resumes_at)
//                     : null,

//                   // Billing
//                   billing_anchor: data.billing_anchor ?? null,
//                   renews_at: data.renews_at ? new Date(data.renews_at) : null,

//                   // Do not modify credits on pause, but clear payment failure flag
//                   payment_failed: false,

//                   // Timestamps and flags
//                   updated_at: new Date(data.updated_at || Date.now()),
//                   webhook_received_at:
//                     admin.firestore.FieldValue.serverTimestamp(),
//                   test_mode: data.test_mode || false,
//                 },
//                 { merge: true }
//               );

//             console.log(
//               `✅ Subscription pause recorded in Firestore for ${data.user_email}`
//             );
//           } catch (error) {
//             console.error(
//               "❌ Error updating pause status in Firestore:",
//               error
//             );
//           }
//           break;
//         case "subscription_unpaused":
//           console.log(
//             "🔑 Subscription unpaused:",
//             data.id,
//             data.customer_email
//           );
//           console.log("Subscription Unpaused Data: ", data);

//           try {
//             await db
//               .collection("Subscriptions")
//               .doc(data.user_email)
//               .set(
//                 {
//                   // Return to active billing state
//                   status: data.status || "active",
//                   status_formatted: data.status_formatted || "Active",
//                   active: true,
//                   cancelled: false,

//                   // Clear pause fields
//                   pause_mode: null,
//                   pause_resumes_at: null,

//                   // Billing
//                   billing_anchor: data.billing_anchor ?? null,
//                   renews_at: data.renews_at ? new Date(data.renews_at) : null,
//                   ends_at: null,

//                   // Do not change credits here; payment events handle credit resets
//                   payment_failed: false,

//                   // Timestamps and flags
//                   updated_at: new Date(data.updated_at || Date.now()),
//                   webhook_received_at:
//                     admin.firestore.FieldValue.serverTimestamp(),
//                   test_mode: data.test_mode || false,
//                 },
//                 { merge: true }
//               );

//             console.log(
//               `✅ Subscription unpaused in Firestore for ${data.user_email}`
//             );
//           } catch (error) {
//             console.error(
//               "❌ Error unpausing subscription in Firestore:",
//               error
//             );
//           }
//           break;

//         case "subscription_updated":
//           console.log(
//             "🔄 Subscription updated:",
//             data.subscription_id,
//             data.user_email
//           );
//           console.log("Subscription Updated Data: ", data);

//           try {
//             await db
//               .collection("Subscriptions")
//               .doc(data.user_email)
//               .update({
//                 // Update subscription details
//                 subscription_id: data.first_subscription_item?.subscription_id,
//                 customer_id: data.customer_id,
//                 order_id: data.order_id,
//                 order_item_id: data.order_item_id,
//                 product_id: data.product_id,
//                 variant_id: data.variant_id,
//                 product_name: data.product_name,
//                 variant_name: data.variant_name,

//                 // Update customer details
//                 user_name: data.user_name,

//                 // Update subscription status
//                 status: data.status,
//                 status_formatted: data.status_formatted,
//                 active: data.status === "active",
//                 cancelled: data.cancelled,

//                 // Update payment details
//                 card_brand: data.card_brand,
//                 card_last_four: data.card_last_four,
//                 payment_processor: data.payment_processor,

//                 // Update billing details
//                 billing_anchor: data.billing_anchor,
//                 renews_at: data.renews_at ? new Date(data.renews_at) : null,
//                 ends_at: data.ends_at ? new Date(data.ends_at) : null,
//                 trial_ends_at: data.trial_ends_at
//                   ? new Date(data.trial_ends_at)
//                   : null,

//                 // Update URLs
//                 update_payment_method_url: data.urls?.update_payment_method,
//                 customer_portal_url: data.urls?.customer_portal,
//                 customer_portal_update_subscription_url:
//                   data.urls?.customer_portal_update_subscription,

//                 // Update timestamps
//                 updated_at: new Date(data.updated_at),
//                 webhook_received_at:
//                   admin.firestore.FieldValue.serverTimestamp(),

//                 // Update test mode flag
//                 test_mode: data.test_mode || false,
//               });

//             console.log(
//               `✅ Subscription updated in Firestore for ${data.user_email}`
//             );
//           } catch (error) {
//             console.error(
//               "❌ Error updating subscription in Firestore:",
//               error
//             );
//           }
//           break;

//         case "subscription_cancelled":
//           console.log(
//             "❌ Subscription cancelled:",
//             data.subscription_id,
//             data.user_email
//           );
//           console.log("Subscription Cancelled Data: ", data);

//           try {
//             await db
//               .collection("Subscriptions")
//               .doc(data.user_email)
//               .update({
//                 // Update subscription status
//                 status: data.status,
//                 status_formatted: data.status_formatted,
//                 active: false,
//                 cancelled: true,

//                 // Update billing details
//                 ends_at: data.ends_at ? new Date(data.ends_at) : new Date(),
//                 renews_at: null,

//                 // Update timestamps
//                 updated_at: new Date(data.updated_at),
//                 webhook_received_at:
//                   admin.firestore.FieldValue.serverTimestamp(),
//                 cancelled_at: admin.firestore.FieldValue.serverTimestamp(),

//                 // Disable credits
//                 credits: 0,
//               });

//             console.log(
//               `✅ Subscription cancelled in Firestore for ${data.user_email}`
//             );
//           } catch (error) {
//             console.error(
//               "❌ Error cancelling subscription in Firestore:",
//               error
//             );
//           }
//           break;

//         case "subscription_expired":
//           console.log("Subscription Expired Data: ", data);
//           console.log(
//             "❌ Subscription expired:",
//             data.subscription_id,
//             data.user_email
//           );

//           try {
//             await db
//               .collection("Subscriptions")
//               .doc(data.user_email)
//               .update({
//                 // Update subscription status
//                 status: data.status,
//                 status_formatted: data.status_formatted,
//                 active: false,
//                 cancelled: true,

//                 // Update billing details
//                 ends_at: data.ends_at ? new Date(data.ends_at) : new Date(),
//                 renews_at: null,

//                 // Update timestamps
//                 updated_at: new Date(data.updated_at),
//                 webhook_received_at:
//                   admin.firestore.FieldValue.serverTimestamp(),
//                 expired_at: admin.firestore.FieldValue.serverTimestamp(),

//                 // Disable credits
//                 credits: 0,
//               });

//             console.log(
//               `✅ Subscription expired in Firestore for ${data.user_email}`
//             );
//           } catch (error) {
//             console.error(
//               "❌ Error expiring subscription in Firestore:",
//               error
//             );
//           }
//           break;

//         case "subscription_payment_failed":
//           console.log(
//             "⚠️ Payment failed for subscription:",
//             data.subscription_id,
//             data.user_email
//           );
//           console.log("Subscription Payment Failed Data: ", data);

//           try {
//             await db
//               .collection("Subscriptions")
//               .doc(data.user_email)
//               .update({
//                 // Update subscription status
//                 status: data.status,
//                 status_formatted: data.status_formatted,
//                 active: false,

//                 // Update payment details
//                 card_brand: data.card_brand,
//                 card_last_four: data.card_last_four,

//                 // Update billing details
//                 renews_at: data.renews_at ? new Date(data.renews_at) : null,
//                 ends_at: data.ends_at ? new Date(data.ends_at) : null,

//                 // Update timestamps
//                 updated_at: new Date(data.updated_at),
//                 webhook_received_at:
//                   admin.firestore.FieldValue.serverTimestamp(),
//                 payment_failed_at: admin.firestore.FieldValue.serverTimestamp(),

//                 // Disable credits temporarily
//                 credits: 0,
//                 payment_failed: true,
//               });

//             console.log(
//               `✅ Payment failure recorded in Firestore for ${data.user_email}`
//             );
//           } catch (error) {
//             console.error(
//               "❌ Error recording payment failure in Firestore:",
//               error
//             );
//           }
//           break;

//         case "subscription_payment_success":
//           console.log(
//             "💰 Payment success:",
//             data.subscription_id,
//             data.user_email
//           );
//           console.log("Subscription Payment Success Data: ", data);

//           // For now, give credits to all successful payments
//           // TODO: If you need to check specific product/variant, you'd need to fetch the subscription details
//           const creditsToGive = 100;

//           console.log(`🎯 Credits to give: ${creditsToGive}`);

//           try {
//             await db
//               .collection("Subscriptions")
//               .doc(data.user_email)
//               .set(
//                 {
//                   // Subscription details
//                   subscription_id: data.subscription_id,
//                   customer_id: data.customer_id,
//                   user_email: data.user_email,
//                   user_name: data.user_name,

//                   // Update subscription status (from invoice data)
//                   status: data.status,
//                   status_formatted: data.status_formatted,
//                   active: true,

//                   // Update payment details
//                   card_brand: data.card_brand,
//                   card_last_four: data.card_last_four,

//                   // Update timestamps
//                   updated_at: new Date(data.updated_at),
//                   webhook_received_at:
//                     admin.firestore.FieldValue.serverTimestamp(),
//                   payment_success_at:
//                     admin.firestore.FieldValue.serverTimestamp(),

//                   // Give credits for successful payment
//                   credits: creditsToGive,
//                   monthly_credits: creditsToGive,
//                   payment_failed: false,

//                   // Payment details from invoice
//                   billing_reason: data.billing_reason,
//                   currency: data.currency,
//                   total: data.total,
//                   total_formatted: data.total_formatted,
//                   invoice_url: data.urls?.invoice_url,

//                   // Test mode flag
//                   test_mode: data.test_mode || false,
//                 },
//                 { merge: true }
//               );

//             console.log(
//               `✅ Payment success recorded in Firestore for ${data.user_email} - Credits: ${creditsToGive}`
//             );
//           } catch (error) {
//             console.error(
//               "❌ Error recording payment success in Firestore:",
//               error
//             );
//           }
//           break;
//         case "subscription_payment_recovered":
//           console.log(
//             "💰 Payment recovered:",
//             data.subscription_id,
//             data.user_email
//           );
//           console.log("Subscription Payment Recovered Data: ", data);

//           try {
//             await db
//               .collection("Subscriptions")
//               .doc(data.user_email)
//               .set(
//                 {
//                   // Subscription details
//                   subscription_id: data.subscription_id,
//                   customer_id: data.customer_id,
//                   user_email: data.user_email,
//                   user_name: data.user_name,

//                   // Update subscription status
//                   status: data.status,
//                   status_formatted: data.status_formatted,
//                   active: true,

//                   // Update payment details
//                   card_brand: data.card_brand,
//                   card_last_four: data.card_last_four,

//                   // Update billing details
//                   renews_at: data.renews_at ? new Date(data.renews_at) : null,
//                   ends_at: data.ends_at ? new Date(data.ends_at) : null,

//                   // Update timestamps
//                   updated_at: new Date(data.updated_at),
//                   webhook_received_at:
//                     admin.firestore.FieldValue.serverTimestamp(),
//                   payment_recovered_at:
//                     admin.firestore.FieldValue.serverTimestamp(),

//                   // Restore credits
//                   credits: 100, // Reset monthly credits
//                   monthly_credits: 100,
//                   payment_failed: false,

//                   // Payment details
//                   billing_reason: data.billing_reason,
//                   currency: data.currency,
//                   total: data.total,
//                   total_formatted: data.total_formatted,
//                   invoice_url: data.urls?.invoice_url,

//                   // Test mode flag
//                   test_mode: data.test_mode || false,
//                 },
//                 { merge: true }
//               );

//             console.log(
//               `✅ Payment recovery recorded in Firestore for ${data.user_email}`
//             );
//           } catch (error) {
//             console.error(
//               "❌ Error recording payment recovery in Firestore:",
//               error
//             );
//           }
//           break;

//         // case "subscription_plan_changed":
//         //   console.log(
//         //     "📦 Subscription plan changed:",
//         //     data.id,
//         //     data.customer_email
//         //   );
//         //   console.log("Subscription Plan Changed Data: ", data);
//         //   // Optional: adjust credits based on plan
//         //   break;

//         // case "license_key_created":
//         //   console.log("🔑 License key created:", data.id, data.customer_email);
//         //   console.log("License Key Created Data: ", data);
//         //   break;

//         // case "license_key_updated":
//         //   console.log("🔑 License key event:", data.id, data.customer_email);
//         //   console.log("License Key Updated Data: ", data);
//         //   break;

//         default:
//           console.log("ℹ️ Unhandled Lemon Squeezy event:", event);
//       }

//       res.status(200).send("Webhook received");
//     } catch (error) {
//       console.error("❌ Webhook processing error:", error);
//       res.status(500).send("Server error");
//     }
//   }
// );

app.post(
  "/webhook/lemonsqueezy",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    console.log(
      "---------------------------------------------------------------🔍 Lemon Squeezy webhook received------------------------------------------------------------------------------------------"
    );

    try {
      const signature = req.headers["x-signature"];
      const body = req.body; // raw body buffer

      // Verify webhook signature
      const hmac = crypto.createHmac("sha256", LEMON_WEBHOOK_SECRET);
      hmac.update(body);
      const digest = hmac.digest("hex");

      if (signature !== digest) {
        console.warn("⚠️ Invalid Lemon Squeezy webhook signature");
        return res.status(400).send("Invalid signature");
      }

      // Parse body after verification
      const webhookData = JSON.parse(body.toString());
      const event = webhookData.meta.event_name;
      const data = webhookData.data.attributes;
      const custom = webhookData.meta.custom_data || {}; // ✅ custom data
      const db = admin.firestore();

      console.log("🔍 Event:", event);
      console.log("📝 Custom Data:", custom);

      // Prefer UID (from checkout custom) as doc ID, fallback to email
      const docId = custom.uid || data.user_email;

      // -----------------------------
      // Helper: assign credits per plan
      // -----------------------------
      const getMonthlyCredits = (productId, variantId) => {
        if (productId === "12345" && variantId === "67890") return 100;
        if (productId === "54321" && variantId === "09876") return 200;
        return 100; // default
      };

      switch (event) {
        // ---------------------------
        // SUBSCRIPTION CREATED
        // ---------------------------
        case "subscription_created": {
          console.log("✅ Subscription created:", data.user_email);
          console.log("docId: ", docId);
          const monthlyCredits = getMonthlyCredits(
            data.product_id,
            data.variant_id
          );
          const subscriptionId = webhookData.data.id;

          await db
            .collection("Subscriptions")
            .doc(docId)
            .set({
              subscription_id: subscriptionId,
              customer_id: data.customer_id,
              user_email: data.user_email,
              user_name: data.user_name,
              product_id: data.product_id,
              variant_id: data.variant_id,
              product_name: data.product_name,
              variant_name: data.variant_name,
              status: data.status,
              status_formatted: data.status_formatted,
              active: data.status === "active",
              cancelled: data.cancelled,
              renews_at: data.renews_at ? new Date(data.renews_at) : null,
              ends_at: data.ends_at ? new Date(data.ends_at) : null,
              created_at: new Date(data.created_at),
              updated_at: new Date(data.updated_at),
              webhook_received_at: admin.firestore.FieldValue.serverTimestamp(),
              test_mode: data.test_mode || false,
              credits: monthlyCredits,
              monthly_credits: monthlyCredits,
              // ✅ Store custom data
              custom_data: custom,
            });

          break;
        }

        // ---------------------------
        // SUBSCRIPTION UPDATED
        // ---------------------------
        case "subscription_updated": {
          console.log("🔄 Subscription updated:", data.user_email);
          const subscriptionId = webhookData.data.id;

          await db
            .collection("Subscriptions")
            .doc(docId)
            .set(
              {
                subscription_id: subscriptionId,
                customer_id: data.customer_id,
                user_email: data.user_email,
                user_name: data.user_name,
                product_id: data.product_id,
                variant_id: data.variant_id,
                product_name: data.product_name,
                variant_name: data.variant_name,
                status: data.status,
                status_formatted: data.status_formatted,
                active: data.status === "active",
                cancelled: data.cancelled,
                renews_at: data.renews_at ? new Date(data.renews_at) : null,
                ends_at: data.ends_at ? new Date(data.ends_at) : null,
                updated_at: new Date(data.updated_at),
                webhook_received_at:
                  admin.firestore.FieldValue.serverTimestamp(),
                test_mode: data.test_mode || false,
                // ✅ keep custom data
                custom_data: custom,
              },
              { merge: true }
            );

          break;
        }

        // ---------------------------
        // PAYMENT SUCCESS
        // ---------------------------
        case "subscription_payment_success": {
          console.log("💰 Payment success:", data.user_email);

          const monthlyCredits = getMonthlyCredits(
            data.product_id,
            data.variant_id
          );

          const subRef = db.collection("Subscriptions").doc(docId);
          await db.runTransaction(async (t) => {
            const doc = await t.get(subRef);
            let currentCredits = 0;
            if (doc.exists) {
              currentCredits = doc.data().credits || 0;
            }

            const newCredits = currentCredits + monthlyCredits;

            t.set(
              subRef,
              {
                status: data.status,
                status_formatted: data.status_formatted,
                active: true,
                credits: newCredits,
                monthly_credits: monthlyCredits,
                renews_at: data.renews_at ? new Date(data.renews_at) : null,
                updated_at: new Date(data.updated_at),
                webhook_received_at:
                  admin.firestore.FieldValue.serverTimestamp(),
                payment_success_at:
                  admin.firestore.FieldValue.serverTimestamp(),
                payment_failed: false,
                billing_reason: data.billing_reason,
                currency: data.currency,
                total: data.total,
                total_formatted: data.total_formatted,
                invoice_url: data.urls?.invoice_url,
                // ✅ keep custom data
                custom_data: custom,
              },
              { merge: true }
            );
          });

          break;
        }

        // ---------------------------
        // PAYMENT FAILED
        // ---------------------------
        case "subscription_payment_failed": {
          console.log("⚠️ Payment failed:", data.user_email);

          await db
            .collection("Subscriptions")
            .doc(docId)
            .set(
              {
                status: data.status,
                status_formatted: data.status_formatted,
                active: false,
                payment_failed: true,
                updated_at: new Date(data.updated_at),
                webhook_received_at:
                  admin.firestore.FieldValue.serverTimestamp(),
                payment_failed_at: admin.firestore.FieldValue.serverTimestamp(),
                // ✅ keep custom data
                custom_data: custom,
              },
              { merge: true }
            );

          break;
        }

        // ---------------------------
        // PAYMENT RECOVERED
        // ---------------------------
        case "subscription_payment_recovered": {
          console.log("💰 Payment recovered:", data.user_email);

          await db
            .collection("Subscriptions")
            .doc(docId)
            .set(
              {
                status: data.status,
                status_formatted: data.status_formatted,
                active: true,
                payment_failed: false,
                updated_at: new Date(data.updated_at),
                webhook_received_at:
                  admin.firestore.FieldValue.serverTimestamp(),
                payment_recovered_at:
                  admin.firestore.FieldValue.serverTimestamp(),
                // ✅ keep custom data
                custom_data: custom,
              },
              { merge: true }
            );

          break;
        }

        // ---------------------------
        // SUBSCRIPTION CANCELLED
        // ---------------------------
        case "subscription_cancelled": {
          console.log("❌ Subscription cancelled:", data.user_email);

          await db
            .collection("Subscriptions")
            .doc(docId)
            .set(
              {
                status: data.status,
                status_formatted: data.status_formatted,
                cancelled: true,
                active: false,
                ends_at: data.ends_at ? new Date(data.ends_at) : null,
                updated_at: new Date(data.updated_at),
                webhook_received_at:
                  admin.firestore.FieldValue.serverTimestamp(),
                cancelled_at: admin.firestore.FieldValue.serverTimestamp(),
                // ✅ keep custom data
                custom_data: custom,
              },
              { merge: true }
            );

          break;
        }

        // ---------------------------
        // SUBSCRIPTION EXPIRED
        // ---------------------------
        case "subscription_expired": {
          console.log("❌ Subscription expired:", data.user_email);

          await db
            .collection("Subscriptions")
            .doc(docId)
            .set(
              {
                status: data.status,
                status_formatted: data.status_formatted,
                active: false,
                cancelled: true,
                ends_at: data.ends_at ? new Date(data.ends_at) : new Date(),
                updated_at: new Date(data.updated_at),
                webhook_received_at:
                  admin.firestore.FieldValue.serverTimestamp(),
                expired_at: admin.firestore.FieldValue.serverTimestamp(),
                credits: 0,
                // ✅ keep custom data
                custom_data: custom,
              },
              { merge: true }
            );

          break;
        }

        default:
          console.log("ℹ️ Unhandled event:", event);
      }

      res.status(200).send("Webhook received");
    } catch (error) {
      console.error("❌ Webhook processing error:", error);
      res.status(500).send("Server error");
    }
  }
);

// import express from "express";
// import bodyParser from "body-parser";
// import { Webhook } from "standardwebhooks";
// import { dodopayments } from "./lib/dodopayments.js";

// const app = express();

// We need the raw body for signature verification
app.use("/webhook/dodo", bodyParser.text({ type: "*/*" }));

const webhook = new Webhook(DODO_PAYMENTS_WEBHOOK_KEY);

app.post("/webhook/dodo", async (req, res) => {
  try {
    const rawBody = req.body;
    const webhookHeaders = {
      "webhook-id": req.header("webhook-id") || "",
      "webhook-signature": req.header("webhook-signature") || "",
      "webhook-timestamp": req.header("webhook-timestamp") || "",
    };

    // Verify signature
    await webhook.verify(rawBody, webhookHeaders);

    const payload = JSON.parse(rawBody);

    if (payload.data.payload_type === "Subscription") {
      switch (payload.type) {
        case "subscription.active":
          const subscription = await dodopayments.subscriptions.retrieve(
            payload.data.subscription_id
          );
          console.log("-------SUBSCRIPTION DATA START ---------");
          console.log(subscription);
          console.log("-------SUBSCRIPTION DATA END ---------");
          break;
        case "subscription.failed":
        case "subscription.cancelled":
        case "subscription.renewed":
        case "subscription.on_hold":
          break;
        default:
          break;
      }
    } else if (payload.data.payload_type === "Payment") {
      switch (payload.type) {
        case "payment.succeeded":
          const paymentDataResp = await dodopayments.payments.retrieve(
            payload.data.payment_id
          );
          console.log("-------PAYMENT DATA START ---------");
          console.log(paymentDataResp);
          console.log("-------PAYMENT DATA END ---------");
          break;
        default:
          break;
      }
    }

    res.status(200).json({ message: "Webhook processed successfully" });
  } catch (error) {
    console.log("----- webhook verification failed -----");
    console.error(error);
    res.status(200).json({ message: "Webhook processed successfully" });
  }
});

// const PORT = process.env.PORT || 3000;
// app.listen(PORT, () => {
//   console.log(`Webhook server running on port ${PORT}`);
// });

// Apply JSON parsing to main app (but not webhooks)
app.use(express.json());

// Initialize Firebase Admin with hardcoded config
if (!admin.apps.length) {
  const serviceAccount = {
    type: "service_account",
    project_id: "clipforge-d3245",
    private_key_id: "8b5ee7fd425f90e7525880ed459a23c98e3ba9f9",
    private_key:
      "-----BEGIN PRIVATE KEY-----\nMIIEvwIBADANBgkqhkiG9w0BAQEFAASCBKkwggSlAgEAAoIBAQC+yhOaj4qs4TwP\ncSEzVmgn1XaXn8QkVNYB4ktEs/WQnEiC6FkKeptDQwl7edg0Fej1zpZSTEn2Ivtf\nk+l9sRmceh9E2YTwsk/UoosvCcNW3zuUKr92MoNTN/PJLWZY+JG7/S1vTdNmuY0Q\nu8p0q11JP/etoYs/Cy/OwntQuBJw4EgWPDK97KKYdHSH1Vfqonz/o7LFeFt7B6ra\nSTWu4ySLRIIiWqeXPNIiWrptDI3wApKg6ifn2qgi98tu5T4GsjsbDvCo8oldZA9d\nfLMi9JdhTaIDTfA1tfK0qdrLVidTmfmCZPlO6Bb6oYImmzbqJ6Q7gCpwcMK1rc3x\nnWthmKn/AgMBAAECggEACVQvLjULllVzDtw8v9pfQGdfI53TxOUDC9eJT6QvAzGp\nGAGNbQY+tkS+X3O/Pxi9Kdu+nOqPCUJ/oRZF6ffxZSXRhpfOOMi3P5HtFVE4ZHSI\n4L9QWlKw+i43tOQL55jL43HHOXSIPDMhcyqDhT3l01GV5j8KZHxDC6yVxAYkHLG9\nABZf8nFKiydpILcRSvrlrY3TtW3yEvN2HFnmRDSxVddolOh2+0bYwvkwP6AGXams\nMRVNhUKlAiu0/Laqxyxu0E1AFyV23qgRgw1C3c8iXoMZBWi9+mku7pFhDV/fyQHr\nvGGbHNpaR5WtGzXMFnwjDo7BsovZTHtYT+ttR04Y4QKBgQD5G/hhqALZj2f0XHxI\nx2+gL/RSadgkXNm2q1AWR85HQzqUW69yHOe2Qsc9B1JXyLBj03CnaRbysRUXop7Y\n4tMm+wsd3nn0k/EZKxVkRVwFMiGIwIN2PwcQ4NBJGu3FTLVo5THN/bXb8t21xZPe\nr3kKn8ohImb4/v/0PIrQVVJeHwKBgQDEER9s11eXjKChO5bkO+iiYJnTYCrHuQn1\nou3jmSygrxMKyjhW2gL7NrKWnegRWa/nFUENkl0cjf0h7e9wIyzuHqbXwI+B9rXa\nqn4pl6d+624fiBKLSXlKQrWHuQqfOvaPZECrsy5iqNygzzOUH1etzeU6xWL+sVCt\njFnPRqR4IQKBgQCl29SlmMrE9jF9xrJNdtRAsI0Y7jYmB9hBQpDhNNAILJ/tNZp7\n/PjeJlonrR9LKWkgHiCsplDMJ9FmWjUvLN7v3khJi95hVLs7Sa9FgtTA9N7VAXDG\nIzLeLwEfG5niOq+ydp+RinIyTuMFataIdwa9ZySaqSAsewQKJuE50wUzewKBgQCA\nXiWRATxcALp6VaVpMMAS7+RGvEPGF6Qpqs7NoM/TNEznV5ajZoFlMF6ktiXmli3Q\nwd2hoR5NP7lnqXyGksEr9e2OfIh4sqpFzDJl0ODc/A9RnalmgGhk8mAfyEroDZa4\nMw8UW3AXMC+jKYW/iPXC2Xcnj2xNDJKhza5PQxUTgQKBgQCGS47NJu1UxdAz2ama\nPKyLEk912nr2FnaP1bFA3xunrdl7LbuzkB0+hXCKM1htmjIictYIjqxKxbpK/EEd\n4cWMVL77SsdXIs4Fj3752iyP+w/LKmab63q8tPuWill2ddhBxrdLlDAck0Hrd7oq\nj/QyRSUYB39eQN4ny8xIG1NHGw==\n-----END PRIVATE KEY-----\n",
    client_email:
      "firebase-adminsdk-fbsvc@clipforge-d3245.iam.gserviceaccount.com",
    client_id: "117586172339999395276",
    auth_uri: "https://accounts.google.com/o/oauth2/auth",
    token_uri: "https://oauth2.googleapis.com/token",
    auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
    client_x509_cert_url:
      "https://www.googleapis.com/robot/v1/metadata/x509/firebase-adminsdk-fbsvc%40clipforge-d3245.iam.gserviceaccount.com",
    universe_domain: "googleapis.com",
  };

  try {
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      projectId: "clipforge-d3245",
    });
    console.log("The service is starting.");
    console.log("✅ Firebase Admin initialized with hardcoded config2");
  } catch (error) {
    console.warn("⚠️ Firebase initialization failed:", error.message);
    console.warn("⚠️ Please update the service account key in the code");
  }
}

// AWS SQS Configuration
const sqsClient = new SQSClient({
  region: process.env.AWS_REGION || "us-east-1",
});

// AWS S3 Configuration
const s3Client = new S3Client({
  region: process.env.AWS_REGION || "us-east-1",
});

// Environment variabless.
const VIDEO_PROCESSING_QUEUE_URL =
  "https://sqs.us-east-1.amazonaws.com/534964941091/clipforge-dev-video-processing";
const S3_BUCKET_NAME = "clipforge-dev-video-storage-3ihlvgvg";
const CLOUDFRONT_DOMAIN =
  process.env.CLOUDFRONT_DOMAIN || "d5fhp9nxevm1b.cloudfront.net";
console.log("🎬 =====S3_BUCKET_NAME=====", S3_BUCKET_NAME);
console.log("🌐 =====CLOUDFRONT_DOMAIN=====", CLOUDFRONT_DOMAIN);

// Helper function to generate signed URL for CloudFront or S3 object
async function generateSignedUrl(s3Key, expiresIn = 518400) {
  // 6 days = 6 * 24 * 60 * 60 = 518400 seconds
  try {
    // Use CloudFront if domain is configured, otherwise fallback to S3
    if (CLOUDFRONT_DOMAIN) {
      // Generate CloudFront signed URL
      const cloudfrontUrl = `https://${CLOUDFRONT_DOMAIN}/${s3Key}`;
      //console.log(`🌐 Generated CloudFront URL for ${s3Key}: ${cloudfrontUrl}`);
      return cloudfrontUrl;
    } else {
      // Fallback to S3 signed URL
      const command = new GetObjectCommand({
        Bucket: S3_BUCKET_NAME,
        Key: s3Key,
      });

      const signedUrl = await getSignedUrl(s3Client, command, { expiresIn });
      console.log(`📦 Generated S3 signed URL for ${s3Key}`);
      return signedUrl;
    }
  } catch (error) {
    console.error(`❌ Error generating signed URL for ${s3Key}:`, error);
    return null;
  }
}

// Helper function to fetch clips for a job and generate signed URLs
async function getClipsWithSignedUrls(jobId) {
  try {
    const db = admin.firestore();
    const clipsSnapshot = await db
      .collection("Clips")
      .where("jobID", "==", jobId)
      .get();

    if (clipsSnapshot.empty) {
      return [];
    }

    const clips = [];
    for (const doc of clipsSnapshot.docs) {
      const clipData = doc.data();
      const clipId = doc.id;

      // Generate signed URL for the short video (prefer short_s3_key over clip_s3_key)
      let signedUrl = null;
      if (clipData.short_s3_key) {
        signedUrl = await generateSignedUrl(clipData.short_s3_key);
      } else if (clipData.clip_s3_key) {
        // Fallback to clip if short is not available
        signedUrl = await generateSignedUrl(clipData.clip_s3_key);
      }

      clips.push({
        id: clipId,
        jobID: clipData.jobID,
        short_name: clipData.short_name,
        liked: clipData.liked,
        topic: clipData.topic,
        virality_score: clipData.virality_score,
        start_time: clipData.start_time,
        end_time: clipData.end_time,
        clip_s3_key: clipData.clip_s3_key, // Original clip (16:9)
        short_s3_key: clipData.short_s3_key, // Short video (9:16)
        signed_url: signedUrl, // Points to short video (9:16 format)
        createdAt:
          clipData.createdAt?.toDate?.()?.toISOString() || clipData.createdAt,
      });
    }

    return clips;
  } catch (error) {
    console.error(`[CLIPS] Error fetching clips for job ${jobId}:`, error);
    return [];
  }
}

// Function to get video details from YouTube API
async function getYouTubeVideoDetails(videoId) {
  try {
    console.log(
      `📺 Getting video details from YouTube API for video ID: ${videoId}`
    );

    const response = await axios.get(`${YOUTUBE_API_BASE_URL}/videos`, {
      params: {
        part: "snippet,contentDetails",
        id: videoId,
        key: YOUTUBE_API_KEY,
      },
    });

    if (response.data.items && response.data.items.length > 0) {
      const video = response.data.items[0];
      const title = video.snippet.title;
      const duration = video.contentDetails.duration;

      // Parse ISO 8601 duration (PT4M13S) to seconds
      const durationMatch = duration.match(
        /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/
      );
      let durationSeconds = 0;
      if (durationMatch) {
        const hours = parseInt(durationMatch[1] || 0);
        const minutes = parseInt(durationMatch[2] || 0);
        const seconds = parseInt(durationMatch[3] || 0);
        durationSeconds = hours * 3600 + minutes * 60 + seconds;
      }

      console.log(`📺 YouTube API - Title: "${title}"`);
      console.log(
        `📺 YouTube API - Duration: ${durationSeconds} seconds (${duration})`
      );

      return {
        success: true,
        title: title,
        duration: durationSeconds,
        duration_iso: duration,
        channelTitle: video.snippet.channelTitle,
        publishedAt: video.snippet.publishedAt,
        description: video.snippet.description,
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
      };
    } else {
      console.log(`📺 YouTube API - No video found for ID: ${videoId}`);
      return {
        success: false,
        error: "Video not found",
        title: null,
        duration: null,
      };
    }
  } catch (error) {
    console.error("❌ YouTube API error:", error.message);
    return {
      success: false,
      error: error.message,
      title: null,
      duration: null,
    };
  }
}

// No database needed - using Firebase Auth only

// Configure multer for file uploads (store in memory)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 500 * 1024 * 1024, // 500MB max file size
  },
  fileFilter: (req, file, cb) => {
    // Accept video files only
    const videoMimeTypes = [
      "video/mp4",
      "video/mpeg",
      "video/quicktime",
      "video/x-msvideo",
      "video/x-matroska",
      "video/webm",
    ];
    if (videoMimeTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Only video files are allowed"));
    }
  },
});

// Helper function to extract video metadata without FFmpeg
async function getVideoMetadata(filePath) {
  try {
    const duration = await getVideoDurationInSeconds(filePath);
    const stats = fs.statSync(filePath);

    return {
      duration: Math.floor(duration),
      width: null, // We won't extract dimensions without ffprobe
      height: null,
      format: path.extname(filePath).substring(1),
      size: stats.size,
    };
  } catch (error) {
    console.error("Error extracting video metadata:", error);
    throw error;
  }
}

// Helper function to extract thumbnail from video
async function extractThumbnail(videoPath, outputPath, timeInSeconds = 1) {
  try {
    console.log(`📸 Extracting thumbnail from video at ${timeInSeconds}s...`);

    // Use FFmpeg to extract a frame at the specified time
    // -ss: seek to position
    // -i: input file
    // -vframes 1: extract only 1 frame
    // -q:v 2: quality (1-31, lower is better)
    const command = `ffmpeg -ss ${timeInSeconds} -i "${videoPath}" -vframes 1 -q:v 2 -y "${outputPath}"`;

    execSync(command, { stdio: "pipe" });

    console.log(`✅ Thumbnail extracted to: ${outputPath}`);
    return outputPath;
  } catch (error) {
    console.error("❌ Error extracting thumbnail:", error.message);
    // Don't throw - thumbnail is optional
    return null;
  }
}

// Helper function to upload file to S3
async function uploadToS3(buffer, key, contentType, metadata = {}) {
  try {
    const command = new PutObjectCommand({
      Bucket: S3_BUCKET_NAME,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      Metadata: metadata,
    });

    await s3Client.send(command);
    console.log(`✅ Uploaded to S3: ${key}`);
    return true;
  } catch (error) {
    console.error(`❌ Failed to upload to S3: ${error.message}`);
    throw error;
  }
}

// Validation schemas
const authSchema = Joi.object({
  idToken: Joi.string().required(),
});

const jobSchema = Joi.object({
  youtubeUrl: Joi.string().uri().optional().messages({
    "string.uri": "Please provide a valid URL",
  }),
  uploadedVideoKey: Joi.string().optional(), // S3 key for uploaded video
  uploadedVideoDuration: Joi.number().optional(), // Duration of uploaded video
  thumbnailS3Key: Joi.string().optional(), // S3 key for thumbnail (uploaded videos only)
  endTime: Joi.number().optional().default(996), // Default to 16:36 in seconds
  startTime: Joi.number().optional().default(40), // Default to 40 seconds
  language: Joi.string().optional().default("en"),
  clipLength: Joi.string().optional(),
  specificMoments: Joi.string()
    .allow("")
    .optional()
    .default("Create engaging clips from this video"),
  genre: Joi.string().optional(),
  videoTitle: Joi.string().optional(),
  ratio: Joi.string().valid("9:16", "1:1", "16:9").optional().default("9:16"),
  cookies: Joi.string().optional(), // Allow cookies field
}).or("youtubeUrl", "uploadedVideoKey"); // Require at least one

// No user updates needed - Firebase handles user data

// Middleware to verify Firebase token
const verifyFirebaseToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "No valid authorization header" });
    }

    const idToken = authHeader.split("Bearer ")[1];

    if (!admin.apps.length) {
      return res.status(503).json({ error: "Firebase not initialized" });
    }

    const decodedToken = await admin.auth().verifyIdToken(idToken);
    req.user = decodedToken;
    next();
  } catch (error) {
    console.error("Token verification error:", error);
    res.status(401).json({ error: "Invalid token" });
  }
};

// Routes

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "OK", timestamp: new Date().toISOString() });
});

// API endpoint to get YouTube video info (thumbnail, title, duration)
app.post("/youtube/info", async (req, res) => {
  const startTime = Date.now();
  console.log("🚀 ===== YOUTUBE INFO ENDPOINT CALLED =====");
  console.log(`🚀 Timestamp: ${new Date().toISOString()}`);
  console.log(`🚀 Request URL: ${req.url}`);
  console.log(`🚀 Request method: ${req.method}`);
  console.log(`🚀 Request body:`, req.body);
  console.log(`🚀 Query params:`, req.query);
  console.log(`🚀 Headers:`, req.headers);

  try {
    const { url } = req.body;
    console.log(`🚀 Received URL from body: ${url}`);

    if (!url) {
      console.log("❌ No URL provided in query parameters");
      return res.status(400).json({
        error: "YouTube URL is required",
        message: "Please provide a YouTube URL as a query parameter",
      });
    }

    // Extract video ID from URL
    console.log(`🔍 Extracting video ID from URL: ${url}`);
    const videoIdMatch = url.match(
      /(?:youtube\.com\/watch\?v=|youtu\.be\/)([^&\n?#]+)/
    );
    const videoId = videoIdMatch ? videoIdMatch[1] : null;
    console.log(`🔍 Extracted video ID: ${videoId}`);

    if (!videoId) {
      console.log("❌ Failed to extract video ID from URL");
      return res.status(400).json({
        error: "Invalid YouTube URL",
        message: "Could not extract video ID from the provided URL",
      });
    }

    console.log(`📺 Getting YouTube video info for ID: ${videoId}`);

    // Use YouTube Data API (no yt-dlp)
    const ytResponse = await getYouTubeVideoDetails(videoId);
    console.log(`📺 getYouTubeVideoDetails response:`, ytResponse);

    if (ytResponse.success) {
      const response = {
        success: true,
        videoId: videoId,
        title: ytResponse.title,
        duration: ytResponse.duration,
        duration_iso: ytResponse.duration_iso || null,
        thumbnailUrl: ytResponse.thumbnailUrl,
        channelTitle: ytResponse.channelTitle,
        publishedAt: ytResponse.publishedAt,
        description: ytResponse.description,
      };

      const endTime = Date.now();
      const duration = endTime - startTime;
      console.log(`✅ YouTube info retrieved successfully in ${duration}ms`);
      console.log(`✅ Response:`, response);
      console.log("🚀 ===== YOUTUBE INFO ENDPOINT SUCCESS =====");

      res.json(response);
    } else {
      console.error(
        `❌ Failed to get YouTube info via API: ${ytResponse.error}`
      );
      const endTime = Date.now();
      const duration = endTime - startTime;
      console.log(`❌ Request failed after ${duration}ms`);
      console.log("🚀 ===== YOUTUBE INFO ENDPOINT FAILED =====");

      res.status(500).json({
        success: false,
        error: "Failed to retrieve video information",
        message: ytResponse.error,
      });
    }
  } catch (error) {
    const endTime = Date.now();
    const duration = endTime - startTime;
    console.error("❌ YouTube info API error:", error);
    console.error(`❌ Error occurred after ${duration}ms`);
    console.error(`❌ Error stack:`, error.stack);
    console.log("🚀 ===== YOUTUBE INFO ENDPOINT ERROR =====");

    res.status(500).json({
      success: false,
      error: "Internal server error",
      message: error.message,
    });
  }
});

// Video upload endpoint
app.post(
  "/video/upload",
  verifyFirebaseToken,
  upload.single("video"),
  async (req, res) => {
    const startTime = Date.now();
    console.log("🎥 ===== VIDEO UPLOAD ENDPOINT CALLED =====");
    console.log(`🎥 Timestamp: ${new Date().toISOString()}`);

    try {
      if (!req.file) {
        return res.status(400).json({
          error: "No video file provided",
          message: "Please upload a video file",
        });
      }

      const { uid, email } = req.user;
      const videoBuffer = req.file.buffer;
      const originalFilename = req.file.originalname;
      const mimeType = req.file.mimetype;

      console.log(
        `🎥 Received video: ${originalFilename} (${videoBuffer.length} bytes)`
      );
      console.log(`🎥 MIME type: ${mimeType}`);
      console.log(`🎥 User: ${email} (${uid})`);

      // Create temporary file to extract metadata
      const tempDir = path.join(__dirname, "temp");
      if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
      }

      const tempFilePath = path.join(
        tempDir,
        `${uuidv4()}_${originalFilename}`
      );
      fs.writeFileSync(tempFilePath, videoBuffer);

      try {
        // Extract video metadata
        console.log("🎥 Extracting video metadata...");
        const metadata = await getVideoMetadata(tempFilePath);
        console.log(`🎥 Video duration: ${metadata.duration} seconds`);
        console.log(
          `🎥 Video dimensions: ${metadata.width}x${metadata.height}`
        );

        // Generate S3 key for the video
        const timestamp = Date.now();
        const fileExtension = path.extname(originalFilename);
        const s3Key = `uploaded-videos/${uid}/${timestamp}${fileExtension}`;

        // Upload to S3
        console.log(`🎥 Uploading to S3: ${s3Key}`);
        await uploadToS3(videoBuffer, s3Key, mimeType, {
          originalname: originalFilename,
          userid: uid,
          duration: metadata.duration.toString(),
          width: metadata.width?.toString() || "",
          height: metadata.height?.toString() || "",
        });

        // Extract and upload thumbnail
        let thumbnailS3Key = null;
        try {
          console.log("📸 Extracting thumbnail from uploaded video...");
          const thumbnailPath = path.join(tempDir, `${uuidv4()}_thumbnail.jpg`);

          // Extract thumbnail at 1 second (or 10% of duration, whichever is less)
          const thumbnailTime = Math.min(1, metadata.duration * 0.1);
          const extractedThumbnail = await extractThumbnail(
            tempFilePath,
            thumbnailPath,
            thumbnailTime
          );

          if (extractedThumbnail && fs.existsSync(thumbnailPath)) {
            // Upload thumbnail to S3
            const thumbnailBuffer = fs.readFileSync(thumbnailPath);
            thumbnailS3Key = `uploaded-videos/${uid}/${timestamp}_thumbnail.jpg`;

            console.log(`📸 Uploading thumbnail to S3: ${thumbnailS3Key}`);
            await uploadToS3(thumbnailBuffer, thumbnailS3Key, "image/jpeg", {
              originalVideo: originalFilename,
              userid: uid,
              type: "thumbnail",
            });

            console.log("✅ Thumbnail uploaded successfully");

            // Clean up thumbnail file
            fs.unlinkSync(thumbnailPath);
          } else {
            console.log(
              "⚠️ Thumbnail extraction failed, skipping thumbnail upload"
            );
          }
        } catch (thumbnailError) {
          console.error(
            "⚠️ Thumbnail extraction/upload failed:",
            thumbnailError.message
          );
          // Don't fail the upload if thumbnail fails
        }

        // Clean up temporary file
        fs.unlinkSync(tempFilePath);

        const endTime = Date.now();
        const duration = endTime - startTime;
        console.log(`✅ Video uploaded successfully in ${duration}ms`);
        console.log("🎥 ===== VIDEO UPLOAD ENDPOINT SUCCESS =====");

        res.json({
          success: true,
          message: "Video uploaded successfully",
          data: {
            s3Key: s3Key,
            thumbnailS3Key: thumbnailS3Key, // Include thumbnail S3 key
            duration: metadata.duration,
            width: metadata.width,
            height: metadata.height,
            size: metadata.size,
            originalFilename: originalFilename,
          },
        });
      } catch (metadataError) {
        // Clean up temporary file on error
        if (fs.existsSync(tempFilePath)) {
          fs.unlinkSync(tempFilePath);
        }
        throw metadataError;
      }
    } catch (error) {
      const endTime = Date.now();
      const duration = endTime - startTime;
      console.error("❌ Video upload error:", error);
      console.error(`❌ Error occurred after ${duration}ms`);
      console.error(`❌ Error stack:`, error.stack);
      console.log("🎥 ===== VIDEO UPLOAD ENDPOINT ERROR =====");

      res.status(500).json({
        success: false,
        error: "Video upload failed",
        message: error.message,
      });
    }
  }
);

// Hello endpoint for testing user authentication
app.get("/hello", verifyFirebaseToken, async (req, res) => {
  try {
    const { uid, email, name, picture } = req.user;
    //console.log("🌍 Hello World! User authenticated:", { uid, email, name });

    // Initialize Firestore
    const db = admin.firestore();
    const now = admin.firestore.FieldValue.serverTimestamp();

    // Check if user already exists in Users collection
    const userDocRef = db.collection("Users").doc(uid);
    const userDoc = await userDocRef.get();

    if (userDoc.exists) {
      //console.log("✅ User already exists in Users collection:", uid);
    } else {
      // Create new user document
      const userData = {
        uid,
        name: name || email.split("@")[0], // Use name or fallback to email prefix
        email,
        profile: {
          photoURL: picture || null,
          displayName: name || email.split("@")[0],
        },

        createdAt: now,
        updatedAt: now,
      };

      await userDocRef.set(userData);
      console.log("✅ New user document created:", uid);
    }

    // Check if subscription already exists in Subscriptions collection
    const subscriptionDocRef = db.collection("Subscriptions").doc(uid);
    const subscriptionDoc = await subscriptionDocRef.get();

    if (subscriptionDoc.exists) {
      //console.log("✅ Subscription already exists for user:", uid);
    } else {
      // Create new subscription document
      const subscriptionData = {
        uid,
        status: "active",
        plan: "free plan",
        createdAt: now,
        updatedAt: now,
        credits: 100,
      };

      await subscriptionDocRef.set(subscriptionData);
      console.log("✅ New subscription document created:", uid);
    }

    res.json({
      message: "Hello World!",
      user: {
        uid,
        email,
        name,
      },
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Hello endpoint error:", error);
    res.status(500).json({ error: "Failed to process hello request" });
  }
});

// Handle preflight OPTIONS request for checkout
app.options("/checkout", (req, res) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.header(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, x-signature"
  );
  res.header("Access-Control-Allow-Credentials", "true");
  res.sendStatus(200);
});

// Helper function to get variant ID from product ID
async function getVariantIdFromProduct(productId) {
  // Known product to variant mappings (fallback)
  const productVariantMap = {
    632025: "991421", // Basic monthly variant ID
    632026: "991422", // Pro monthly variant ID
    640862: "991423", // Enterprise monthly variant ID
  };

  // Check if we have a known mapping first
  if (productVariantMap[productId]) {
    console.log(
      `[CHECKOUT] Using known variant mapping: ${productId} -> ${productVariantMap[productId]}`
    );
    return productVariantMap[productId];
  }

  try {
    const productResponse = await axios.get(
      `https://api.lemonsqueezy.com/v1/products/${productId}`,
      {
        headers: {
          Authorization: `Bearer ${LEMON_SQUEEZY_API_KEY}`,
          Accept: "application/vnd.api+json",
        },
      }
    );

    console.log(
      "Product response:",
      JSON.stringify(productResponse.data, null, 2)
    );

    if (productResponse.data.data) {
      const product = productResponse.data.data;
      console.log("Product relationships:", product.relationships);

      if (
        product.relationships &&
        product.relationships.variants &&
        product.relationships.variants.data
      ) {
        const variants = product.relationships.variants.data;
        console.log("Variants found:", variants);

        if (variants.length > 0) {
          return variants[0].id;
        }
      }
    }

    console.log("No variants found for product:", productId);
    return null;
  } catch (error) {
    console.error(
      "Error fetching variant for product:",
      error.response?.data || error.message
    );
    return null;
  }
}

// In your Express app
app.post("/checkout", async (req, res) => {
  console.log(
    "---------------------------------------------------------------🔍 Checkout endpoint called------------------------------------------------------------------------------------------"
  );
  console.log(
    "--------------------------------------------------------------------------------------------------------------------------------------------------"
  );
  try {
    const { email, uid, productId } = req.body;

    if (!email) {
      return res.status(400).json({ error: "Email is required" });
    }

    if (!uid) {
      return res.status(400).json({ error: "User ID is required" });
    }

    if (!productId) {
      return res.status(400).json({ error: "Product ID is required" });
    }

    console.log(
      `[CHECKOUT] Creating checkout for user ${uid} (Product ID: ${productId})`
    );

    // Get variant ID from product ID
    const variantId = await getVariantIdFromProduct(productId);
    if (!variantId) {
      return res.status(400).json({
        error: "No variants found for this product",
        message: `Product ${productId} has no available variants`,
      });
    }

    console.log(
      `[CHECKOUT] Using variant ID: ${variantId} for product: ${productId}`
    );

    // Call Lemon Squeezy API to create a checkout session
    const response = await axios.post(
      "https://api.lemonsqueezy.com/v1/checkouts",
      {
        data: {
          type: "checkouts",
          attributes: {
            checkout_data: {
              email: email,
              custom: {
                uid: String(uid),
                productId: String(productId),
                email: String(email),
              },
            },
            checkout_options: {
              embed: false,
              media: false,
              logo: true,
              button_color: "#7047EB",
            },
            expires_at: null,
            preview: false,
            test_mode: true, // Set to true for testing
          },
          relationships: {
            store: {
              data: {
                type: "stores",
                id: "202380", // Your store ID
              },
            },
            variant: {
              data: {
                type: "variants",
                id: variantId,
              },
            },
          },
        },
      },
      {
        headers: {
          Authorization: `Bearer ${LEMON_SQUEEZY_API_KEY}`,
          "Content-Type": "application/vnd.api+json",
          Accept: "application/vnd.api+json",
        },
      }
    );

    console.log(`[CHECKOUT] Checkout created successfully for ${email}`);

    // Set CORS headers
    res.header("Access-Control-Allow-Origin", "*");
    res.header(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, DELETE, OPTIONS"
    );
    res.header(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, x-signature"
    );
    res.header("Access-Control-Allow-Credentials", "true");

    // Return checkout URL to frontend
    res.json({
      checkout_url: response.data.data.attributes.url,
      checkout_id: response.data.data.id,
    });
  } catch (error) {
    console.error(
      "❌ Checkout creation failed:",
      error.response?.data || error.message
    );

    // Set CORS headers for error response
    res.header("Access-Control-Allow-Origin", "*");
    res.header(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, DELETE, OPTIONS"
    );
    res.header(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, x-signature"
    );
    res.header("Access-Control-Allow-Credentials", "true");

    res.status(500).json({
      error: "Failed to create checkout",
      details: error.response?.data || error.message,
    });
  }
});

// Login endpoint - just verify Firebase token
app.post("/auth/login", async (req, res) => {
  try {
    const { error, value } = authSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ error: error.details[0].message });
    }

    const { idToken } = value;

    if (!admin.apps.length) {
      return res.status(503).json({ error: "Firebase not initialized" });
    }

    // Verify Firebase token
    const decodedToken = await admin.auth().verifyIdToken(idToken);
    const { uid, email, name, picture } = decodedToken;

    console.log(`✅ User authenticated: ${email}`);

    // Return user data from Firebase
    const userResponse = {
      uid,
      email,
      displayName: name,
      photoURL: picture,
      provider: "google.com",
    };

    res.json({
      success: true,
      user: userResponse,
      message: "Authentication successful",
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(401).json({ error: "Authentication failed" });
  }
});

// Get current user profile from Firebase
app.get("/user/profile", verifyFirebaseToken, async (req, res) => {
  try {
    const { uid, email, name, picture } = req.user;

    const userResponse = {
      uid,
      email,
      displayName: name,
      photoURL: picture,
      provider: "google.com",
    };

    res.json({ success: true, user: userResponse });
  } catch (error) {
    console.error("Profile fetch error:", error);
    res.status(500).json({ error: "Failed to fetch profile" });
  }
});

// Logout endpoint
app.post("/auth/logout", verifyFirebaseToken, async (req, res) => {
  try {
    const { email } = req.user;
    console.log(`✅ User logged out: ${email}`);

    res.json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (error) {
    console.error("Logout error:", error);
    res.status(500).json({ error: "Logout failed" });
  }
});

// Create job endpoint
app.post("/jobs/create", verifyFirebaseToken, async (req, res) => {
  try {
    const { error, value } = jobSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: "Validation error",
        details: error.details[0].message,
      });
    }

    const {
      youtubeUrl,
      uploadedVideoKey,
      uploadedVideoDuration,
      thumbnailS3Key,
      endTime,
      startTime,
      language,
      clipLength,
      specificMoments,
      genre,
      videoTitle,
      ratio,
    } = value;
    const { uid, email } = req.user;

    // Determine if this is a YouTube video or uploaded video
    const isUploadedVideo = !!uploadedVideoKey;

    let videoId = null;
    let youtubeApiInfo = null;
    let finalTitle = null;
    let finalDuration = null;
    let finalChannel = null;
    let videoPlatform = "uploaded";
    let videoUrl = null;

    if (isUploadedVideo) {
      // Handle uploaded video
      console.log("🎥 Processing uploaded video...");
      console.log(`🎥 S3 Key: ${uploadedVideoKey}`);
      console.log(`🎥 Duration: ${uploadedVideoDuration} seconds`);

      finalTitle = videoTitle || "Uploaded Video";
      finalDuration = uploadedVideoDuration;
      videoUrl = `s3://${S3_BUCKET_NAME}/${uploadedVideoKey}`;
      videoPlatform = "uploaded";
    } else {
      // Handle YouTube URL
      // Extract video ID from URL
      const videoIdMatch = youtubeUrl.match(
        /(?:youtube\.com\/watch\?v=|youtu\.be\/)([^&\n?#]+)/
      );
      videoId = videoIdMatch ? videoIdMatch[1] : null;

      // Get video details from YouTube API
      if (videoId) {
        console.log("📺 Getting video details from YouTube API...");
        youtubeApiInfo = await getYouTubeVideoDetails(videoId);

        if (youtubeApiInfo.success) {
          console.log(`📺 YouTube API - Title: "${youtubeApiInfo.title}"`);
          console.log(
            `📺 YouTube API - Duration: ${youtubeApiInfo.duration} seconds`
          );
          console.log(
            `📺 YouTube API - Channel: ${youtubeApiInfo.channelTitle}`
          );
        } else {
          console.warn(`⚠️ YouTube API failed: ${youtubeApiInfo.error}`);
        }
      }

      // Use only YouTube API data
      finalTitle = youtubeApiInfo?.title || null;
      finalDuration = youtubeApiInfo?.duration || null;
      finalChannel = youtubeApiInfo?.channelTitle || null;
      videoUrl = youtubeUrl;
      videoPlatform = "youtube";
    }

    // Check and deduct credits BEFORE creating job
    try {
      if (finalDuration && finalDuration > 0) {
        // Convert seconds to minutes and round up
        const creditsToDeduct = Math.ceil(finalDuration / 60);
        console.log(
          `💳 Checking credits: ${creditsToDeduct} credits needed for video duration: ${finalDuration} seconds (${creditsToDeduct} minutes)`
        );

        // Initialize Firestore for credit check
        const db = admin.firestore();

        // Get current subscription
        const subscriptionRef = db.collection("Subscriptions").doc(uid);
        const subscriptionDoc = await subscriptionRef.get();

        if (subscriptionDoc.exists) {
          const subscriptionData = subscriptionDoc.data();
          const currentCredits = subscriptionData.credits || 0;

          if (currentCredits >= creditsToDeduct) {
            // Deduct credits
            const newCredits = currentCredits - creditsToDeduct;
            await subscriptionRef.update({
              credits: newCredits,
              updated_at: admin.firestore.FieldValue.serverTimestamp(),
            });

            console.log(
              `✅ Credits deducted: ${currentCredits} → ${newCredits} (${creditsToDeduct} credits used)`
            );
          } else {
            console.warn(
              `⚠️ Insufficient credits: ${currentCredits} available, ${creditsToDeduct} required`
            );

            // Return error response for insufficient credits
            return res.status(400).json({
              error: "Insufficient credits",
              message: `You need ${creditsToDeduct} credits to process this video, but you only have ${currentCredits} credits available.`,
              data: {
                required: creditsToDeduct,
                available: currentCredits,
                videoDuration: finalDuration,
              },
            });
          }
        } else {
          console.warn(`⚠️ No subscription found for user: ${uid}`);

          // Return error response for no subscription
          return res.status(400).json({
            error: "No subscription found",
            message:
              "You don't have an active subscription. Please subscribe to process videos.",
            data: {
              userId: uid,
            },
          });
        }
      } else {
        console.warn(
          "⚠️ No valid video duration found, skipping credit deduction"
        );
      }
    } catch (creditError) {
      console.error("❌ Failed to check/deduct credits:", creditError.message);

      // Return error response for credit system failure
      return res.status(500).json({
        error: "Credit system error",
        message: "Failed to process credits. Please try again.",
        data: {
          error: creditError.message,
        },
      });
    }

    // Generate unique job ID
    const jobID = uuidv4();

    // Initialize Firestore
    const db = admin.firestore();

    // Create job document with video info
    const jobData = {
      uid,
      ratio: ratio || "9:16",
      language: language || "en", // Default language
      type: "clip", // Default type (can be "clip" or "short")
      segments_url: null, // Will be updated later
      video_url: videoUrl, // YouTube URL or S3 path
      video_platform: videoPlatform, // Platform type (youtube or uploaded)
      video_title: videoTitle || finalTitle, // prefer provided title
      video_id: videoId, // Video ID extracted from URL (YouTube only)
      video_duration: finalDuration, // Video duration
      video_uploader: finalChannel, // Video uploader/channel (YouTube only)
      uploaded_video_s3_key: uploadedVideoKey || null, // S3 key for uploaded video
      uploaded_video_thumbnail_s3_key: thumbnailS3Key || null, // S3 key for uploaded video thumbnail
      thumbnail_url:
        (isUploadedVideo && thumbnailS3Key
          ? `https://${S3_BUCKET_NAME}.s3.amazonaws.com/${thumbnailS3Key}`
          : null) ||
        youtubeApiInfo?.thumbnailUrl ||
        (videoId
          ? `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`
          : null) ||
        null,
      clip_length: clipLength || null,
      specific_moments:
        specificMoments || "Create engaging clips from this video",
      genre: genre || null,
      youtube_api_title: youtubeApiInfo?.title || null, // YouTube API title
      youtube_api_duration: youtubeApiInfo?.duration || null, // YouTube API duration
      youtube_api_channel: youtubeApiInfo?.channelTitle || null, // YouTube API channel
      youtube_api_thumbnail: youtubeApiInfo?.thumbnailUrl || null, // YouTube API thumbnail
      transcript_url: null, // Will be updated later
      endTime: Number.isFinite(endTime)
        ? endTime
        : Number.isFinite(finalDuration)
        ? finalDuration
        : 0,
      startTime: Number.isFinite(startTime) ? startTime : 0,
      status: "Job Created",
      status_description: "Job created successfully",
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    // Add to Firestore Jobs collection
    await db.collection("Jobs").doc(jobID).set(jobData);

    console.log(`✅ Job created: ${jobID} for user ${email}`);

    // Comprehensive logging of video details
    console.log("🎬 ===== VIDEO DETAILS SUMMARY =====");
    console.log(`🎬 Job ID: ${jobID}`);
    console.log(`🎬 Video Platform: ${videoPlatform}`);

    if (isUploadedVideo) {
      console.log(`🎥 Uploaded Video S3 Key: ${uploadedVideoKey}`);
      console.log(`🎥 Video Title: "${finalTitle}"`);
      console.log(`🎥 Video Duration: ${finalDuration} seconds`);
    } else {
      console.log(`🎬 YouTube URL: ${youtubeUrl}`);
      console.log(`🎬 Video ID: ${videoId}`);
      console.log(`🎬 Final Title: "${finalTitle}"`);
      console.log(`🎬 Final Duration: ${finalDuration} seconds`);
      console.log(`🎬 Final Channel: ${finalChannel}`);
    }

    console.log(`🎬 Start Time: ${startTime || "Not specified"}`);
    console.log(`🎬 End Time: ${endTime || "Not specified"}`);

    if (youtubeApiInfo?.success) {
      console.log("📺 YouTube API Results:");
      console.log(`📺   Title: "${youtubeApiInfo.title}"`);
      console.log(`📺   Duration: ${youtubeApiInfo.duration} seconds`);
      console.log(`📺   Channel: ${youtubeApiInfo.channelTitle}`);
      console.log(`📺   Published: ${youtubeApiInfo.publishedAt}`);
      console.log(`📺   Thumbnail: ${youtubeApiInfo.thumbnailUrl}`);
    }
    console.log("🎬 =================================");

    console.log("🎬 =====Sending SQS message to video processing queue=====");

    // Send SQS message to video processing queue
    try {
      if (!VIDEO_PROCESSING_QUEUE_URL) {
        console.warn(
          "⚠️ VIDEO_PROCESSING_QUEUE_URL not set; skipping SQS message"
        );
      } else {
        const messageBody = {
          videoUrl: isUploadedVideo ? null : youtubeUrl,
          video_s3_key: isUploadedVideo ? uploadedVideoKey : null, // Pass S3 key for uploaded videos
          jobID: jobID,
          userID: uid,
          endTime: endTime,
          startTime: startTime,
          language: "en",
          ratio: ratio,
          clipLength: clipLength || "Auto (0m-3m)",
          cookies: value.cookies || null, // Include cookies from the request
          specificMoments:
            specificMoments || "Create engaging clips from this video", // Include specific moments from the request
        };

        await sqsClient.send(
          new SendMessageCommand({
            QueueUrl: VIDEO_PROCESSING_QUEUE_URL,
            MessageBody: JSON.stringify(messageBody),
          })
        );
        console.log("📨 Sent video processing job:"); //, messageBody);
      }
    } catch (sqsError) {
      console.error("❌ Failed to send SQS message:", sqsError.message);
      // Don't throw - we don't want to fail job creation if SQS fails
    }

    res.json({
      success: true,
      jobID,
      message: "Job created successfully",
      data: {
        jobID,
        userID: uid,
        videoUrl: videoUrl,
        videoPlatform: videoPlatform,
        youtubeUrl: isUploadedVideo ? null : youtubeUrl,
        uploadedVideoKey: isUploadedVideo ? uploadedVideoKey : null,
        status: "pending",
      },
    });
  } catch (error) {
    console.error("Job creation error:", error);
    res.status(500).json({
      error: "Failed to create job",
      message: error.message,
    });
  }
});

// Get all jobs for a user
app.get("/jobs", verifyFirebaseToken, async (req, res) => {
  try {
    const { uid } = req.user;
    console.log(`[JOBS] Fetching jobs for user: ${uid}`);

    // Initialize Firestore
    const db = admin.firestore();

    // Query jobs collection for the user
    const jobsSnapshot = await db
      .collection("Jobs")
      .where("uid", "==", uid)
      .orderBy("createdAt", "desc")
      .get();

    if (jobsSnapshot.empty) {
      console.log(`[JOBS] No jobs found for user: ${uid}`);
      return res.json({
        success: true,
        jobs: [],
        count: 0,
        message: "No jobs found for this user",
      });
    }

    // Convert documents to array and fetch clips for each job
    const jobs = [];
    for (const doc of jobsSnapshot.docs) {
      const jobData = doc.data();
      const jobId = doc.id;

      // Fetch clips with signed URLs for this job
      const clips = await getClipsWithSignedUrls(jobId);

      jobs.push({
        id: jobId,
        ...jobData,
        clips: clips, // Include clips with signed URLs
        // Convert Firestore timestamps to ISO strings for JSON response
        createdAt:
          jobData.createdAt?.toDate?.()?.toISOString() || jobData.createdAt,
        updatedAt:
          jobData.updatedAt?.toDate?.()?.toISOString() || jobData.updatedAt,
      });
    }

    console.log(`[JOBS] Found ${jobs.length} jobs for user: ${uid}`);

    res.json({
      success: true,
      jobs: jobs,
      count: jobs.length,
      message: `Found ${jobs.length} job(s) for user`,
    });
  } catch (error) {
    console.error("[JOBS] Error fetching jobs:", error);
    res.status(500).json({
      error: "Failed to fetch jobs",
      message: error.message,
    });
  }
});

// GET /clips/:jobId - Fetch clips for a specific job with signed URLs
app.get("/clips/:jobId", verifyFirebaseToken, async (req, res) => {
  try {
    const { jobId } = req.params;
    const { uid } = req.user;

    console.log(`[CLIPS] Fetching clips for job ${jobId} for user: ${uid}`);

    const db = admin.firestore();
    const jobDoc = await db.collection("Jobs").doc(jobId).get();

    if (!jobDoc.exists) {
      return res.status(404).json({
        success: false,
        error: "Job not found",
      });
    }

    const jobData = jobDoc.data();

    // Verify the job belongs to the authenticated user
    if (jobData.uid !== uid) {
      return res.status(403).json({
        success: false,
        error: "Access denied. Job does not belong to user.",
      });
    }

    // Fetch clips with signed URLs for this job
    const clips = await getClipsWithSignedUrls(jobId);

    console.log(`[CLIPS] Found ${clips.length} clips for job ${jobId}`);

    res.json({
      success: true,
      clips: clips,
      count: clips.length,
    });
  } catch (error) {
    console.error("[CLIPS] Error fetching clips:", error);
    res.status(500).json({
      success: false,
      error: "Internal server error",
    });
  }
});

// Get a specific job by ID
app.get("/jobs/:jobId", verifyFirebaseToken, async (req, res) => {
  try {
    const { jobId } = req.params;
    const { uid } = req.user;
    console.log(`[JOBS] Fetching job ${jobId} for user: ${uid}`);

    // Initialize Firestore
    const db = admin.firestore();

    // Get the specific job document
    const jobDoc = await db.collection("Jobs").doc(jobId).get();

    if (!jobDoc.exists) {
      console.log(`[JOBS] Job ${jobId} not found`);
      return res.status(404).json({
        error: "Job not found",
        message: `Job with ID ${jobId} does not exist`,
      });
    }

    const jobData = jobDoc.data();

    // Check if the job belongs to the authenticated user
    if (jobData.uid !== uid) {
      console.log(
        `[JOBS] User ${uid} attempted to access job ${jobId} owned by ${jobData.uid}`
      );
      return res.status(403).json({
        error: "Access denied",
        message: "You don't have permission to access this job",
      });
    }

    console.log(`[JOBS] Job ${jobId} found for user: ${uid}`);

    // Fetch clips with signed URLs for this job
    const clips = await getClipsWithSignedUrls(jobId);

    res.json({
      success: true,
      job: {
        id: jobDoc.id,
        ...jobData,
        clips: clips, // Include clips with signed URLs
        // Convert Firestore timestamps to ISO strings for JSON response
        createdAt:
          jobData.createdAt?.toDate?.()?.toISOString() || jobData.createdAt,
        updatedAt:
          jobData.updatedAt?.toDate?.()?.toISOString() || jobData.updatedAt,
      },
    });
  } catch (error) {
    console.error("[JOBS] Error fetching job:", error);
    res.status(500).json({
      error: "Failed to fetch job",
      message: error.message,
    });
  }
});

// Delete a specific job by ID
app.delete("/jobs/:jobId", verifyFirebaseToken, async (req, res) => {
  try {
    const { jobId } = req.params;
    const { uid } = req.user;
    console.log(`[JOBS] Deleting job ${jobId} for user: ${uid}`);

    // Initialize Firestore
    const db = admin.firestore();

    // Get the specific job document first to check ownership
    const jobDoc = await db.collection("Jobs").doc(jobId).get();

    if (!jobDoc.exists) {
      console.log(`[JOBS] Job ${jobId} not found`);
      return res.status(404).json({
        error: "Job not found",
        message: `Job with ID ${jobId} does not exist`,
      });
    }

    const jobData = jobDoc.data();

    // Check if the job belongs to the authenticated user
    if (jobData.uid !== uid) {
      console.log(
        `[JOBS] User ${uid} attempted to delete job ${jobId} owned by ${jobData.uid}`
      );
      return res.status(403).json({
        error: "Access denied",
        message: "You don't have permission to delete this job",
      });
    }

    // Check if job is in a state that allows deletion
    if (jobData.status === "processing") {
      console.log(`[JOBS] Cannot delete job ${jobId} - currently processing`);
      return res.status(400).json({
        error: "Cannot delete job",
        message: "Cannot delete a job that is currently being processed",
      });
    }

    // Delete the job document
    await db.collection("Jobs").doc(jobId).delete();

    console.log(`[JOBS] Job ${jobId} deleted successfully for user: ${uid}`);

    res.json({
      success: true,
      message: `Job ${jobId} deleted successfully`,
      deletedJob: {
        id: jobId,
        status: jobData.status,
        video_url: jobData.video_url,
        deletedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    console.error("[JOBS] Error deleting job:", error);
    res.status(500).json({
      error: "Failed to delete job",
      message: error.message,
    });
  }
});

// Update user profile - Firebase handles user data updates
app.put("/user/profile", verifyFirebaseToken, async (req, res) => {
  res.status(501).json({
    error: "Not implemented",
    message: "User profile updates are handled by Firebase Auth directly",
  });
});

// Delete user account - Firebase handles account deletion
app.delete("/user/account", verifyFirebaseToken, async (req, res) => {
  res.status(501).json({
    error: "Not implemented",
    message: "Account deletion is handled by Firebase Auth directly",
  });
});

// Get all users (admin only) - Firebase handles user management
app.get("/admin/users", verifyFirebaseToken, async (req, res) => {
  try {
    // Simple admin check - hardcoded admin emails
    const adminEmails = ["manifest.dailly@gmail.com", "your-email@example.com"];
    if (!adminEmails.includes(req.user.email)) {
      return res.status(403).json({ error: "Admin access required" });
    }

    res.status(501).json({
      error: "Not implemented",
      message: "User management is handled by Firebase Auth Console",
    });
  } catch (error) {
    console.error("Admin users fetch error:", error);
    res.status(500).json({ error: "Failed to fetch users" });
  }
});

// Download all clips as ZIP endpoint
app.get("/clips/:jobId/download-zip", verifyFirebaseToken, async (req, res) => {
  try {
    const { jobId } = req.params;
    const { uid } = req.user;

    console.log(`📦 Creating ZIP for job ${jobId} by user ${uid}`);

    // Get all clips for the job
    const clips = await getClipsWithSignedUrls(jobId);

    if (!clips || clips.length === 0) {
      return res.status(404).json({
        error: "No clips found",
        message: "No clips available for this job",
      });
    }

    // Create ZIP file
    const zip = new JSZip();
    let addedClips = 0;

    // Add each clip to the ZIP
    for (const clip of clips) {
      if (clip.signed_url) {
        try {
          console.log(`📥 Downloading clip: ${clip.short_name}`);

          // Fetch the video file from CloudFront/S3
          const response = await axios.get(clip.signed_url, {
            responseType: "arraybuffer",
            timeout: 30000, // 30 second timeout
          });

          if (response.status === 200) {
            // Add to ZIP with proper filename
            const filename = `${
              clip.short_name || `clip_${addedClips + 1}`
            }.mp4`;
            zip.file(filename, response.data);
            addedClips++;
            console.log(`✅ Added clip to ZIP: ${filename}`);
          }
        } catch (error) {
          console.error(
            `❌ Failed to download clip ${clip.short_name}:`,
            error.message
          );
          // Continue with other clips
        }
      }
    }

    if (addedClips === 0) {
      return res.status(500).json({
        error: "No clips could be downloaded",
        message: "Failed to download any clips for the ZIP file",
      });
    }

    // Generate ZIP file
    console.log(`📦 Generating ZIP with ${addedClips} clips...`);
    const zipBuffer = await zip.generateAsync({ type: "nodebuffer" });

    // Get project title for filename
    const db = admin.firestore();
    const jobDoc = await db.collection("Jobs").doc(jobId).get();
    const projectTitle = jobDoc.exists
      ? jobDoc.data().video_title || "clips"
      : "clips";

    // Clean filename (remove special characters)
    const cleanTitle = projectTitle
      .replace(/[^a-zA-Z0-9\s]/g, "")
      .replace(/\s+/g, "_");
    const filename = `${cleanTitle}_${addedClips}_clips.zip`;

    // Set response headers
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Length", zipBuffer.length);

    console.log(
      `✅ ZIP created successfully: ${filename} (${zipBuffer.length} bytes)`
    );

    // Send ZIP file
    res.send(zipBuffer);
  } catch (error) {
    console.error("❌ Error creating ZIP:", error);
    res.status(500).json({
      error: "Failed to create ZIP",
      message: "An error occurred while creating the ZIP file",
    });
  }
});

// Error handling middleware
app.use((error, req, res, next) => {
  console.error("Unhandled error:", error);
  res.status(500).json({ error: "Internal server error" });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: "Endpoint not found" });
});

app.listen(PORT, () => {
  console.log("Starting User Management service...videodetails added");
  console.log(`🚀 User Management service started on port ${PORT}`);
  console.log(
    `🔥 Firebase: ${admin.apps.length ? "Initialized" : "Not initialized"}`
  );
  console.log(`📝 No database - using Firebase Auth only`);
});

module.exports = app;
