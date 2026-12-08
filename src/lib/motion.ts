/**
 * Shared motion for the details drawers.
 *
 * Every drawer slides its panel and fades its scrim, so both carry
 * `DRAWER_MOTION` alongside their own `transition-transform` or
 * `transition-opacity`: one timing keeps them in step with each other and the
 * drawers in step with one another. Opening decelerates into place; closing
 * accelerates away over a shorter run.
 */

export const DRAWER_MOTION =
  "data-[state=open]:duration-200 data-[state=open]:ease-out data-[state=closed]:duration-150 data-[state=closed]:ease-in motion-reduce:transition-none";
