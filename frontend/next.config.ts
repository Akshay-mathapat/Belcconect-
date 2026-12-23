import type { NextConfig } from "next";
import path from "path";

const googleClientId =
  process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID;
if (!googleClientId) {
  throw new Error(
    "FATAL: NEXT_PUBLIC_GOOGLE_CLIENT_ID (or GOOGLE_CLIENT_ID) environment variable is missing."
  );
}

const appUrl =
  process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL;
if (!appUrl) {
  throw new Error(
    "FATAL: NEXT_PUBLIC_APP_URL (or APP_URL) environment variable is missing."
  );
}

const privateNoIndexPaths = [
  "/account",
  "/account/:path*",
  "/admin",
  "/admin/:path*",
  "/provider",
  "/provider/:path*",
  "/job-provider",
  "/job-provider/:path*",
  "/jobprovider",
  "/jobprovider/:path*",
  "/bookings",
  "/bookings/:path*",
  "/book",
  "/book/:path*",
  "/auth",
  "/auth/:path*",
  "/login",
  "/login/:path*",
  "/register",
  "/register/:path*",
];

const privateNoIndexHeaders = privateNoIndexPaths.map((source) => ({
  source,
  headers: [
    {
      key: "X-Robots-Tag",
      value: "noindex, nofollow",
    },
  ],
}));

const nextConfig: NextConfig = {
  devIndicators: false,
  experimental: {
    agentUpgrade: "security",
  },
  env: {
    NEXT_PUBLIC_GOOGLE_CLIENT_ID: googleClientId,
    NEXT_PUBLIC_APP_URL: appUrl,
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "images.unsplash.com" },
    ],
  },
  async redirects() {
    return [
      {
        source: "/register/provider",
        destination: "/auth?mode=signup&role=provider",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      ...privateNoIndexHeaders,
      {
        source: "/:path*",
        headers: [
          {
            key: "X-DNS-Prefetch-Control",
            value: "on",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "X-XSS-Protection",
            value: "1; mode=block",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(self), geolocation=(self), microphone=(self)",
          },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://unpkg.com https://accounts.google.com https://www.clarity.ms https://*.clarity.ms",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
              "font-src 'self' https://fonts.gstatic.com data:",
              "img-src 'self' data: blob: https://images.unsplash.com https://api.dicebear.com https://unpkg.com https://*.basemaps.cartocdn.com https://server.arcgisonline.com https://*.tile.openstreetmap.org https://*.clarity.ms https://c.clarity.ms https://c.bing.com",
              // connect-src: allows connections to local ports, OSRM, LiveKit, Dev Tunnels, Google, Render signaling server, and Microsoft Clarity
              "connect-src 'self' ws: wss: http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:* https://accounts.google.com https://router.project-osrm.org https://*.livekit.cloud wss://*.livekit.cloud https://*.devtunnels.ms wss://*.devtunnels.ms https://*.onrender.com wss://*.onrender.com https://*.clarity.ms https://c.clarity.ms https://c.bing.com",
              "media-src 'self' blob:",
              "frame-src 'self' https://accounts.google.com",
              "object-src 'none'",
              "frame-ancestors 'none'"
            ].join("; "),
          },
        ],
      },
    ];
  },
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve = config.resolve || {};
      config.resolve.fallback = {
        ...config.resolve.fallback,
        net: false,
        dns: false,
        tls: false,
        fs: false,
        crypto: false,
      };
    }
    return config;
  },
};

export default nextConfig;