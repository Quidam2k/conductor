/** Wait until nothing slides or fades in any more. A screen slides in from the
 *  side, so measured too early everything on it is too far right. Animations
 *  that never end (the LIVE badge) are left out. */
const settled = (page) => page.evaluate(() => Promise.all(document.getAnimations()
    .filter(a => Number.isFinite(a.effect.getComputedTiming().endTime))
    .map(a => a.finished.catch(() => {})))); // cancelled: its element went away

module.exports = { settled };
