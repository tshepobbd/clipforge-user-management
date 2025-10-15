// Lambda handler for user management service
const serverlessExpress = require("@codegenie/serverless-express");
const app = require("./index");

// Configure serverless-express
const serverlessExpressInstance = serverlessExpress.configure({
  app,
  resolutionMode: "CALLBACK",
});

// Lambda handler function
exports.handler = async (event, context) => {
  try {
    console.log("Lambda event:", JSON.stringify(event, null, 2));

    // Set proper headers for CORS
    if (event.headers && !event.headers["Content-Type"]) {
      event.headers["Content-Type"] = "application/json";
    }

    // Add CORS headers
    if (!event.headers) {
      event.headers = {};
    }

    event.headers["Access-Control-Allow-Origin"] = "*";
    event.headers["Access-Control-Allow-Methods"] =
      "GET, POST, PUT, DELETE, OPTIONS";
    event.headers["Access-Control-Allow-Headers"] =
      "Content-Type, Authorization";

    // Handle preflight requests
    if (event.httpMethod === "OPTIONS") {
      return {
        statusCode: 200,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
        },
        body: "",
      };
    }

    return await serverlessExpressInstance(event, context);
  } catch (error) {
    console.error("Lambda error:", error);
    return {
      statusCode: 500,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        error: "Internal server error",
        message: error.message,
      }),
    };
  }
};
