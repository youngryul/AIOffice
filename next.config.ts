import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      // Instagram 소개 캐릭터 그림 업로드 (최대 8MB + multipart 여유분)
      bodySizeLimit: "9mb",
    },
  },
};

export default nextConfig;
