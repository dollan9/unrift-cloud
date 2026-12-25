import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Unrift Cloud",
    short_name: "Unrift",
    description: "Private control panel for Unrift.",
    start_url: "/",
    display: "standalone",
    background_color: "#141516",
    theme_color: "#000000",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}