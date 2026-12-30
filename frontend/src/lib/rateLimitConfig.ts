export type RateLimitKeyStrategy = "ip" | "user" | "account" | "pair" | "challenge";

export interface RateLimitPolicy {
  id: string;
  maxRequests: number;
  windowSeconds: number;
  keyStrategy: RateLimitKeyStrategy;
  failClosed: boolean;
  fallbackToMemory: boolean;
  description: string;
}

export const RATE_LIMIT_POLICIES = {
  // Authentication & Session
  authLoginIp: {
    id: "auth_login_ip",
    maxRequests: 20,
    windowSeconds: 60,
    keyStrategy: "ip",
    failClosed: true,
    fallbackToMemory: false,
    description: "User login per IP"
  },
  authLoginAccount: {
    id: "auth_login_account",
    maxRequests: 10,
    windowSeconds: 15 * 60,
    keyStrategy: "account",
    failClosed: true,
    fallbackToMemory: false,
    description: "Failed login attempts per normalized account"
  },
  adminLogin: {
    id: "admin_login",
    maxRequests: 5,
    windowSeconds: 15 * 60,
    keyStrategy: "ip",
    failClosed: true,
    fallbackToMemory: false,
    description: "Admin login per IP"
  },
  authRegister: {
    id: "auth_register",
    maxRequests: 5,
    windowSeconds: 5 * 60,
    keyStrategy: "ip",
    failClosed: true,
    fallbackToMemory: false,
    description: "Account registration per IP"
  },
  authOAuth: {
    id: "auth_oauth",
    maxRequests: 10,
    windowSeconds: 5 * 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Google OAuth & mobile exchange per IP"
  },
  forgotPasswordIp: {
    id: "forgot_password_ip",
    maxRequests: 5,
    windowSeconds: 15 * 60,
    keyStrategy: "ip",
    failClosed: true,
    fallbackToMemory: false,
    description: "Forgot password per IP"
  },
  forgotPasswordAccount: {
    id: "forgot_password_account",
    maxRequests: 5,
    windowSeconds: 15 * 60,
    keyStrategy: "account",
    failClosed: true,
    fallbackToMemory: false,
    description: "Forgot password per account"
  },
  verifyResetOtpIp: {
    id: "verify_reset_otp_ip",
    maxRequests: 5,
    windowSeconds: 5 * 60,
    keyStrategy: "ip",
    failClosed: true,
    fallbackToMemory: false,
    description: "Verify reset OTP per IP"
  },
  verifyResetOtpChallenge: {
    id: "verify_reset_otp_challenge",
    maxRequests: 5,
    windowSeconds: 15 * 60,
    keyStrategy: "challenge",
    failClosed: true,
    fallbackToMemory: false,
    description: "Max failed OTP attempts per challenge"
  },
  resetPassword: {
    id: "reset_password",
    maxRequests: 5,
    windowSeconds: 5 * 60,
    keyStrategy: "ip",
    failClosed: true,
    fallbackToMemory: false,
    description: "Reset password per IP"
  },
  socketTicket: {
    id: "socket_ticket",
    maxRequests: 30,
    windowSeconds: 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Socket ticket issuance per authenticated user"
  },
  nativeSession: {
    id: "native_session",
    maxRequests: 30,
    windowSeconds: 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Native session sync per authenticated user"
  },

  // Maps & Location (Preserved)
  directionsIp: {
    id: "directions_ip",
    maxRequests: 120,
    windowSeconds: 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Directions per IP"
  },
  directionsUser: {
    id: "directions_user",
    maxRequests: 60,
    windowSeconds: 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Directions per user"
  },
  reverseGeocodeIp: {
    id: "reverse_geocode_ip",
    maxRequests: 120,
    windowSeconds: 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Reverse geocode per IP"
  },
  reverseGeocodeUser: {
    id: "reverse_geocode_user",
    maxRequests: 60,
    windowSeconds: 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Reverse geocode per user"
  },
  mapTileIp: {
    id: "map_tile_ip",
    maxRequests: 300,
    windowSeconds: 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Map tiles per IP"
  },
  mapTileUser: {
    id: "map_tile_user",
    maxRequests: 300,
    windowSeconds: 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Map tiles per user"
  },
  areaZeroResults: {
    id: "area_zero_results",
    maxRequests: 30,
    windowSeconds: 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Area zero results per IP"
  },

  // Jobs, Uploads, Feedback & Account
  createJob: {
    id: "create_job",
    maxRequests: 20,
    windowSeconds: 60 * 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Job creation per hour"
  },
  jobApplication: {
    id: "job_application",
    maxRequests: 10,
    windowSeconds: 60 * 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Job applications per hour"
  },
  contactEmployer: {
    id: "contact_employer",
    maxRequests: 5,
    windowSeconds: 60 * 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Contact employer per hour"
  },
  resumeUpload: {
    id: "resume_upload",
    maxRequests: 10,
    windowSeconds: 15 * 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Resume upload per 15 minutes"
  },
  generalUpload: {
    id: "general_upload",
    maxRequests: 10,
    windowSeconds: 15 * 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "General upload per 15 minutes"
  },
  feedbackSubmit: {
    id: "feedback_submit",
    maxRequests: 10,
    windowSeconds: 15 * 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Feedback submission per 15 minutes"
  },
  usabilitySubmit: {
    id: "usability_submit",
    maxRequests: 15,
    windowSeconds: 15 * 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Usability evaluation per 15 minutes"
  },
  supportRequest: {
    id: "support_request",
    maxRequests: 5,
    windowSeconds: 10 * 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Support request per 10 minutes"
  },
  accountDeleteIp: {
    id: "account_delete_ip",
    maxRequests: 20,
    windowSeconds: 60 * 60,
    keyStrategy: "ip",
    failClosed: true,
    fallbackToMemory: false,
    description: "Account deletion per IP"
  },
  accountDeleteUser: {
    id: "account_delete_user",
    maxRequests: 3,
    windowSeconds: 60 * 60,
    keyStrategy: "user",
    failClosed: true,
    fallbackToMemory: false,
    description: "Account deletion per user"
  },

  // Business-Critical APIs
  bookingCreate: {
    id: "booking_create",
    maxRequests: 10,
    windowSeconds: 5 * 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Create booking per user"
  },
  bookingCancelReschedule: {
    id: "booking_cancel_reschedule",
    maxRequests: 10,
    windowSeconds: 5 * 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Cancel or reschedule booking per user"
  },
  callInitiateUser: {
    id: "call_initiate_user",
    maxRequests: 5,
    windowSeconds: 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Initiate voice call per user"
  },
  callInitiatePair: {
    id: "call_initiate_pair",
    maxRequests: 3,
    windowSeconds: 60,
    keyStrategy: "pair",
    failClosed: false,
    fallbackToMemory: true,
    description: "Repeated calls per caller-recipient pair"
  },
  chatMessage: {
    id: "chat_message",
    maxRequests: 60,
    windowSeconds: 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Chat messages per user"
  },
  reviewSubmit: {
    id: "review_submit",
    maxRequests: 5,
    windowSeconds: 60 * 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Review submission per user"
  },
  providerAvailability: {
    id: "provider_availability",
    maxRequests: 30,
    windowSeconds: 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Provider availability updates per provider"
  },
  providerSearch: {
    id: "provider_search",
    maxRequests: 60,
    windowSeconds: 60,
    keyStrategy: "ip",
    failClosed: false,
    fallbackToMemory: true,
    description: "Provider/service search per minute"
  },
  pushSubscribe: {
    id: "push_subscribe",
    maxRequests: 10,
    windowSeconds: 5 * 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Push notification subscription per user"
  },
  liveLocationUpdate: {
    id: "live_location_update",
    maxRequests: 120,
    windowSeconds: 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Live location updates per user"
  },
  reportAbuse: {
    id: "report_abuse",
    maxRequests: 5,
    windowSeconds: 60 * 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "Report user or provider per hour"
  },
  generalAuthenticatedBaseline: {
    id: "general_auth_baseline",
    maxRequests: 120,
    windowSeconds: 60,
    keyStrategy: "user",
    failClosed: false,
    fallbackToMemory: true,
    description: "General authenticated API baseline"
  }
} as const satisfies Record<string, RateLimitPolicy>;

/**
 * Progressive exponential backoff schedule (seconds) for repeated failed login attempts.
 * 1-3: 0s, 4: 2s, 5: 4s, 6: 8s, 7: 16s, 8: 32s, 9-10+: 60s (capped to prevent permanent lockout abuse).
 */
export function getExponentialBackoffSeconds(failedAttempts: number): number {
  if (failedAttempts <= 3) return 0;
  if (failedAttempts === 4) return 2;
  if (failedAttempts === 5) return 4;
  if (failedAttempts === 6) return 8;
  if (failedAttempts === 7) return 16;
  if (failedAttempts === 8) return 32;
  return 60;
}

export function isTurnstileEnabled(): boolean {
  return process.env.TURNSTILE_ENABLED === "true" && Boolean(process.env.TURNSTILE_SECRET_KEY);
}
