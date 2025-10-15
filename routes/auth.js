const express = require("express");
const Joi = require("joi");
const User = require("../models/User");
const { verifyFirebaseToken } = require("../middleware/auth");

const router = express.Router();

// Validation schemas
const authSchema = Joi.object({
  idToken: Joi.string().required().messages({
    "string.empty": "ID token is required",
    "any.required": "ID token is required",
  }),
});

const userUpdateSchema = Joi.object({
  displayName: Joi.string().min(1).max(100).messages({
    "string.min": "Display name must be at least 1 character",
    "string.max": "Display name must be less than 100 characters",
  }),
  preferences: Joi.object({
    notifications: Joi.boolean(),
    autoProcess: Joi.boolean(),
  }),
});

/**
 * POST /auth/login
 * Login or register user with Firebase ID token
 */
router.post("/login", async (req, res) => {
  try {
    const { error, value } = authSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: "Validation error",
        details: error.details[0].message,
      });
    }

    const { idToken } = value;

    // Verify Firebase token
    const admin = require("firebase-admin");
    if (!admin.apps.length) {
      return res.status(503).json({
        error: "Service unavailable",
        message: "Firebase authentication is not configured",
      });
    }

    const decodedToken = await admin.auth().verifyIdToken(idToken);
    const { uid, email, name, picture } = decodedToken;

    // Check if user exists
    let user = await User.findOne({ uid });

    if (!user) {
      // Create new user
      user = new User({
        uid,
        email,
        displayName: name,
        photoURL: picture,
        provider: "google.com",
      });
      await user.save();
      console.log(`✅ New user created: ${email}`);
    } else {
      // Update last login
      user.lastLoginAt = new Date();
      await user.save();
      console.log(`✅ User logged in: ${email}`);
    }

    // Return user data (without sensitive info)
    const userResponse = {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      preferences: user.preferences,
    };

    res.json({
      success: true,
      user: userResponse,
      message: "Authentication successful",
    });
  } catch (error) {
    console.error("Login error:", error);

    if (error.code === "auth/id-token-expired") {
      return res.status(401).json({
        error: "Token expired",
        message: "Please refresh your authentication token",
      });
    }

    res.status(401).json({
      error: "Authentication failed",
      message: "Invalid or expired token",
    });
  }
});

/**
 * GET /auth/profile
 * Get current user profile
 */
router.get("/profile", verifyFirebaseToken, async (req, res) => {
  try {
    const user = await User.findOne({ uid: req.user.uid });
    if (!user) {
      return res.status(404).json({
        error: "User not found",
        message: "User profile does not exist",
      });
    }

    const userResponse = {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      preferences: user.preferences,
    };

    res.json({ success: true, user: userResponse });
  } catch (error) {
    console.error("Profile fetch error:", error);
    res.status(500).json({
      error: "Internal server error",
      message: "Failed to fetch user profile",
    });
  }
});

/**
 * PUT /auth/profile
 * Update user profile
 */
router.put("/profile", verifyFirebaseToken, async (req, res) => {
  try {
    const { error, value } = userUpdateSchema.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: "Validation error",
        details: error.details[0].message,
      });
    }

    const user = await User.findOne({ uid: req.user.uid });
    if (!user) {
      return res.status(404).json({
        error: "User not found",
        message: "User profile does not exist",
      });
    }

    // Update allowed fields
    if (value.displayName) user.displayName = value.displayName;
    if (value.preferences) {
      user.preferences = { ...user.preferences, ...value.preferences };
    }

    await user.save();

    const userResponse = {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      preferences: user.preferences,
    };

    res.json({
      success: true,
      user: userResponse,
      message: "Profile updated successfully",
    });
  } catch (error) {
    console.error("Profile update error:", error);
    res.status(500).json({
      error: "Internal server error",
      message: "Failed to update profile",
    });
  }
});

/**
 * DELETE /auth/account
 * Deactivate user account
 */
router.delete("/account", verifyFirebaseToken, async (req, res) => {
  try {
    const user = await User.findOne({ uid: req.user.uid });
    if (!user) {
      return res.status(404).json({
        error: "User not found",
        message: "User profile does not exist",
      });
    }

    // Soft delete - mark as inactive
    user.isActive = false;
    await user.save();

    console.log(`✅ User account deactivated: ${user.email}`);

    res.json({
      success: true,
      message: "Account deactivated successfully",
    });
  } catch (error) {
    console.error("Account deletion error:", error);
    res.status(500).json({
      error: "Internal server error",
      message: "Failed to deactivate account",
    });
  }
});

module.exports = router;
