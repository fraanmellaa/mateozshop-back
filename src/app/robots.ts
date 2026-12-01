import type { MetadataRoute } from "next";

// El panel no se indexa: ningún buscador debe rastrear nada de este dominio.
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", disallow: "/" }] };
}
