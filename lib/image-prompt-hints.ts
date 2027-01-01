// pi appends these English hints to a prompt containing images so the model
// can map coordinates back to the original screenshot. They are model input,
// not the user's words: hide them in the transcript, title and edit box while
// the stored session message keeps them for the model.
const IMAGE_PROMPT_HINTS = [
  /^\[Image converted from [^\]\n]+ to [^\]\n]+\.\]$/,
  /^\[Image: original \d+x\d+, displayed at \d+x\d+\. Multiply coordinates by \d+(?:\.\d+)? to map to original image\.\]$/,
  /^\[Image omitted: [^\]\n]+\.\]$/,
];

export function isImagePromptHintLine(line: string): boolean {
  const trimmed = line.trim();
  return IMAGE_PROMPT_HINTS.some((pattern) => pattern.test(trimmed));
}

/** Removes the trailing image hints pi appended after the user's prompt. */
export function stripImagePromptHints(text: string): string {
  const lines = text.split(/\r?\n/);
  let end = lines.length;
  while (end > 0 && isImagePromptHintLine(lines[end - 1])) end -= 1;
  if (end === lines.length) return text;
  while (end > 0 && lines[end - 1].trim() === "") end -= 1;
  return lines.slice(0, end).join("\n");
}
