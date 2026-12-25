import { HttpError } from "./http.js";

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const jpgSignature = Buffer.from([255, 216, 255]);

export function imageFormat(bytes) {
  if (Buffer.isBuffer(bytes) && bytes.length <= 25_000_000) {
    if (bytes.length > pngSignature.length && bytes.subarray(0, pngSignature.length).equals(pngSignature)) return "png";
    if (bytes.length > jpgSignature.length && bytes.subarray(0, jpgSignature.length).equals(jpgSignature)) return "jpg";
  }
  throw new HttpError(502, "AI_INVALID_IMAGE", "The AI returned an unusable image. Try again.");
}
