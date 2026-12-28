/**
 * How long a browser may keep a file of public/ that keeps the same address from one deploy to the next. Without this every
 * visit asked the server about every picture and the font again ("max-age=0"), one round trip each on a mobile connection.
 * Pages and scripts are left alone: they must be fresh after a deploy. null = keep the server's default.
 */
export function staticCachePolicy(filePath: string): string | null {
  if (/\.woff2$/i.test(filePath)) return 'public, max-age=2592000';
  // A changed picture reaches every phone within a day; meanwhile the old copy shows at once.
  if (/\.(png|jpe?g|webp|gif|svg)$/i.test(filePath)) return 'public, max-age=86400, stale-while-revalidate=604800';
  return null;
}
