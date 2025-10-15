const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    uid: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    photoURL: {
      type: String,
      validate: {
        validator: function (v) {
          return !v || /^https?:\/\/.+\.(jpg|jpeg|png|gif|webp)$/i.test(v);
        },
        message: "Photo URL must be a valid image URL",
      },
    },
    provider: {
      type: String,
      default: "google.com",
      enum: ["google.com", "facebook.com", "twitter.com", "github.com"],
    },
    createdAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    lastLoginAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    preferences: {
      notifications: {
        type: Boolean,
        default: true,
      },
      autoProcess: {
        type: Boolean,
        default: false,
      },
      theme: {
        type: String,
        enum: ["light", "dark", "auto"],
        default: "auto",
      },
      language: {
        type: String,
        default: "en",
        maxlength: 5,
      },
    },
    metadata: {
      totalVideosProcessed: { type: Number, default: 0 },
      totalClipsCreated: { type: Number, default: 0 },
      lastVideoProcessed: { type: Date },
      subscription: {
        type: {
          type: String,
          enum: ["free", "premium", "enterprise"],
          default: "free",
        },
        expiresAt: { type: Date },
        features: [String],
      },
    },
  },
  {
    timestamps: true, // Adds createdAt and updatedAt automatically
    toJSON: {
      transform: function (doc, ret) {
        // Remove sensitive fields from JSON output
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Indexes for better query performance
userSchema.index({ email: 1, isActive: 1 });
userSchema.index({ createdAt: -1 });
userSchema.index({ lastLoginAt: -1 });

// Virtual for user's full profile URL
userSchema.virtual("profileUrl").get(function () {
  return `/api/users/${this.uid}`;
});

// Instance method to check if user is premium
userSchema.methods.isPremium = function () {
  return (
    this.metadata.subscription.type === "premium" ||
    this.metadata.subscription.type === "enterprise"
  );
};

// Instance method to check if subscription is active
userSchema.methods.hasActiveSubscription = function () {
  if (!this.metadata.subscription.expiresAt) return false;
  return this.metadata.subscription.expiresAt > new Date();
};

// Static method to find active users
userSchema.statics.findActive = function () {
  return this.find({ isActive: true });
};

// Static method to find users by provider
userSchema.statics.findByProvider = function (provider) {
  return this.find({ provider, isActive: true });
};

// Pre-save middleware to update lastLoginAt
userSchema.pre("save", function (next) {
  if (this.isModified("lastLoginAt") || this.isNew) {
    this.lastLoginAt = new Date();
  }
  next();
});

// Pre-save middleware to validate email format
userSchema.pre("save", function (next) {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(this.email)) {
    return next(new Error("Invalid email format"));
  }
  next();
});

const User = mongoose.model("User", userSchema);

module.exports = User;
