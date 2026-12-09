import { ImageResponse } from "next/og";

export const alt = "Atlas Portfolio";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{
        display: "flex",
        width: "100%",
        height: "100%",
        alignItems: "center",
        justifyContent: "space-between",
        overflow: "hidden",
        background: "#112732",
        color: "#f2f6f7",
        padding: "72px 84px",
        fontFamily: "Arial, sans-serif",
      }}>
        <div style={{ display: "flex", maxWidth: 650, flexDirection: "column", gap: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
            <svg width="64" height="64" viewBox="0 0 36 36" fill="none">
              <path d="M18 3 33 30H3L18 3Z" stroke="#53c3b5" strokeWidth="2.4" strokeLinejoin="round" />
              <path d="m10 23 5-7 4 4 7-9" stroke="#53c3b5" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="26" cy="11" r="2" fill="#53c3b5" />
            </svg>
            <span style={{ fontSize: 42, fontWeight: 700, letterSpacing: -2 }}>atlas<span style={{ color: "#53c3b5" }}>.</span></span>
          </div>
          <div style={{ color: "#9fe3d7", fontSize: 21, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase" }}>Portfolio clarity</div>
          <div style={{ fontSize: 62, fontWeight: 700, letterSpacing: -2, lineHeight: 1.08 }}>A clearer view of your investments.</div>
        </div>
        <div style={{
          display: "flex",
          width: 300,
          height: 300,
          alignItems: "center",
          justifyContent: "center",
          border: "1px solid #31545c",
          borderRadius: 40,
          background: "linear-gradient(145deg, #193b43 0%, #153139 100%)",
          transform: "rotate(7deg)",
        }}>
          <svg width="240" height="200" viewBox="0 0 240 200" fill="none">
            <path d="M20 160H220M20 120H220M20 80H220M20 40H220" stroke="#37636a" strokeWidth="1" />
            <path d="m24 147 44-35 38 14 43-58 32 20 35-48" stroke="#53c3b5" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="218" cy="40" r="10" fill="#9fe3d7" />
          </svg>
        </div>
        <div style={{ position: "absolute", top: -150, right: -70, width: 400, height: 400, border: "1px solid #254650", borderRadius: 999 }} />
        <div style={{ position: "absolute", bottom: -210, left: 410, width: 440, height: 440, border: "1px solid #254650", borderRadius: 999 }} />
      </div>
    ),
    { ...size },
  );
}
