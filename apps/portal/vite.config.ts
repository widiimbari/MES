import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import tailwind from "@tailwindcss/vite";

const rootDir = fileURLToPath(new URL(".", import.meta.url));
const apiOrigin = "http://127.0.0.1:" + (process.env.MES_PORT || "47131");

/**
 * Embeds the verbatim copyright notices and full SIL OFL 1.1 license text
 * from both installed IBM Plex font packages directly into portal.css so
 * three-file bundles (index.html, portal.css, portal.js) carry complete OFL
 * attribution wherever the inline WOFF2 fonts are distributed.
 */
function ibmPlexOflBanner(): Plugin {
  const readLicense = (pkg: string) =>
    readFileSync(resolve(rootDir, "node_modules", pkg, "LICENSE"), "utf8").replace(/\r\n/g, "\n").trim();

  return {
    name: "ibm-plex-ofl-banner",
    generateBundle(_options, bundle) {
      const sansLicense = readLicense("@fontsource/ibm-plex-sans");
      const monoLicense = readLicense("@fontsource/ibm-plex-mono");
      const marker = "This Font Software is licensed under the SIL Open Font License, Version 1.1.";
      const sansIdx = sansLicense.indexOf(marker);
      const monoIdx = monoLicense.indexOf(marker);
      if (sansIdx < 0 || monoIdx < 0) {
        throw new Error("Expected SIL Open Font License 1.1 text in @fontsource/ibm-plex-{sans,mono}/LICENSE");
      }
      const sansCopyright = sansLicense.slice(0, sansIdx).trim();
      const monoCopyright = monoLicense.slice(0, monoIdx).trim();
      const oflBody = sansLicense.slice(sansIdx).trim();
      if (monoLicense.slice(monoIdx).trim() !== oflBody) {
        throw new Error("SIL OFL 1.1 body mismatch between ibm-plex-sans and ibm-plex-mono LICENSE");
      }
      const banner = [
        "/*!",
        " * Bundled Font Software Attribution & License",
        " *",
        " * @fontsource/ibm-plex-sans:",
        ` * ${sansCopyright}`,
        " *",
        " * @fontsource/ibm-plex-mono:",
        ` * ${monoCopyright}`,
        " *",
        ...oflBody.split("\n").map((line) => (line ? ` * ${line}` : " *")),
        " */",
        "",
      ].join("\n");

      for (const asset of Object.values(bundle)) {
        if (asset.type === "asset" && asset.fileName === "portal.css" && typeof asset.source === "string") {
          asset.source = banner + asset.source;
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [tailwind(), ibmPlexOflBanner()],
  build: {
    assetsInlineLimit: 40_000,
    rollupOptions:{output:{entryFileNames:"portal.js",assetFileNames:"portal.[ext]"}},
  },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: apiOrigin,
        changeOrigin: true,
        configure(proxy) {
          proxy.on("proxyReq", (forward, req) => {
            const localHost = req.headers.host || "";
            if (/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(localHost)
                && req.headers.origin === "http://" + localHost) {
              forward.setHeader("Origin", apiOrigin);
            }
          });
        },
      },
    },
  },
});
