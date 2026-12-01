/** Avatar por defecto de Discord (el mismo que pone Discord a quien no tiene). */
export function defaultDiscordAvatar(discordId: string): string {
  const index = Number(BigInt(discordId) >> BigInt(22)) % 6;
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

/**
 * Email que se guarda. La columna es obligatoria y única: sin un email válido
 * de Discord se guarda uno que no existe (dominio .invalid) y no choca con nadie.
 */
export function storedEmail(email: string | null | undefined, discordId: string): string {
  const clean = email?.trim().toLowerCase() ?? "";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) ? clean : `discord-${discordId}@discord.invalid`;
}
