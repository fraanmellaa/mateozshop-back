import { after } from "next/server";

import { directoAction } from "@/app/utils/panel/directo";
import { idSchema } from "@/app/utils/panel/schemas";
import { noticeBonusChange } from "@/app/utils/predictionNotices";
import { cancelStreamPrediction } from "@/app/utils/streamPredictions";

export const dynamic = "force-dynamic";

// Anula el «¿cuánto paga?» sin resultado: no paga a nadie.
export const POST = directoAction("anular-bono", idSchema, async ({ id }) => {
  await cancelStreamPrediction(id);
  after(() => noticeBonusChange(id, "cancel"));
  return { id };
});
