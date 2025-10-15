const admin = require("firebase-admin");

/**
 * Middleware to verify Firebase ID token
 * Expects Authorization header: "Bearer <idToken>"
 */
const verifyFirebaseToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        error: "No valid authorization header",
        message: 'Include "Authorization: Bearer <token>" header',
      });
    }

    const idToken = authHeader.split("Bearer ")[1];

    if (!admin.apps.length) {
      return res.status(503).json({
        error: "Firebase not initialized",
        message: "Service is not properly configured",
      });
    }

    const decodedToken = await admin.auth().verifyIdToken(idToken);
    req.user = decodedToken;
    next();
  } catch (error) {
    console.error("Token verification error:", error);

    if (error.code === "auth/id-token-expired") {
      return res.status(401).json({
        error: "Token expired",
        message: "Please refresh your authentication token",
      });
    }

    if (error.code === "auth/invalid-id-token") {
      return res.status(401).json({
        error: "Invalid token",
        message: "The provided token is not valid",
      });
    }

    res.status(401).json({
      error: "Authentication failed",
      message: "Unable to verify user identity",
    });
  }
};

/**
 * Middleware to check if user is admin
 * Requires verifyFirebaseToken to be called first
 */
const requireAdmin = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const adminEmails = ["manifest.dailly@gmail.com", "your-email@example.com"];

  if (!adminEmails.includes(req.user.email)) {
    return res.status(403).json({
      error: "Admin access required",
      message: "This endpoint requires administrator privileges",
    });
  }

  next();
};

/**
 * Optional auth middleware - doesn't fail if no token
 * Useful for endpoints that work with or without auth
 */
const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      req.user = null;
      return next();
    }

    const idToken = authHeader.split("Bearer ")[1];

    if (admin.apps.length) {
      const decodedToken = await admin.auth().verifyIdToken(idToken);
      req.user = decodedToken;
    }

    next();
  } catch (error) {
    // For optional auth, we don't fail on token errors
    req.user = null;
    next();
  }
};

module.exports = {
  verifyFirebaseToken,
  requireAdmin,
  optionalAuth,
};
