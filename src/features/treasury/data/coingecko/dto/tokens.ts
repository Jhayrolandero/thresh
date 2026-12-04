import { z } from "zod";

const tokenDto = z.object({
  attributes: z.object({
    address: z.string(),
    image_url: z.string().nullable().optional(),
  }),
});

export const tokensMultiDto = z.object({ data: z.array(tokenDto) });

/**
 * Token address to image URL, for the tokens CoinGecko has a real image for.
 * Tokens it does not know are left out of the response; a placeholder such as
 * "missing.png" is not an image, so only https URLs count.
 */
export function toTokenImages(dto: z.infer<typeof tokensMultiDto>): Map<string, string> {
  const images = new Map<string, string>();
  for (const { attributes: a } of dto.data) {
    if (a.image_url?.startsWith("https://")) images.set(a.address, a.image_url);
  }
  return images;
}
