// Imagen de un premio: una URL completa (https://…) o una ruta de la propia
// web que empiece por «/» (p. ej. /slots/sweet-bonanza.jpg, de public/ en el
// front). Las tiradas de casino usan rutas; el resto, URLs.
//
// Vale en servidor y en cliente: lo usan la API y los dos formularios, para
// que acepten exactamente lo mismo.

const MAX_LENGTH = 2000;

export function isProductImage(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const image = value.trim();
  if (!image || image.length > MAX_LENGTH || /\s/.test(image)) return false;
  // Ruta de la web: una sola barra al principio («//host» sería otra web).
  if (image.startsWith("/")) return image.length > 1 && !image.startsWith("//") && !image.includes("\\");
  try {
    const { protocol } = new URL(image);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/** El mismo criterio, para el atributo `pattern` de los formularios. */
export const PRODUCT_IMAGE_PATTERN = "(https?://\\S+|/[^/\\s\\\\][^\\s\\\\]*)";

export const PRODUCT_IMAGE_HELP = "Una URL (https://…) o una ruta de la web que empiece por / (p. ej. /slots/nombre.jpg)";

// Web pública, para pintar en el panel las imágenes guardadas como ruta. Solo
// https: el panel no admite imágenes de otro origen sin cifrar.
const WEB_ORIGIN = (
  process.env.NEXT_PUBLIC_APP_URL?.startsWith("https://") ? process.env.NEXT_PUBLIC_APP_URL : "https://mateoz.com"
).replace(/\/+$/, "");

/**
 * Dirección con la que el panel pinta la imagen de un premio: una ruta de la
 * web (/slots/…) no existe en el panel, así que se pide a la web pública.
 */
export function panelImageSrc(image: string): string {
  return image.startsWith("/") && !image.startsWith("//") ? `${WEB_ORIGIN}${image}` : image;
}
