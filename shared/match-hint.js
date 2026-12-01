// Admin → Possible matches: a suggestion for each pair, so pairs can be filtered and decided in batches.
// Nothing here decides anything; a person still presses "Same product" or "Different".
//   same      names alike (80%+), or near-identical photos and names 60%+, and no variant word conflict
//   different each name has its own flavour / scent / variant word, or one has a "version" word the other lacks
//   unsure    everything else
// Name similarity is the same measure the automatic review uses (pipeline/review.js re-exports it).
import { nameTokens } from './normalize.js';

const bigrams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
function dice(a, b) {
  if (a === b) return a ? 1 : 0;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a), B = bigrams(b);
  let inter = 0;
  for (const [g, n] of A) inter += Math.min(n, B.get(g) || 0);
  return (2 * inter) / (a.length - 1 + b.length - 1);
}

const SPELLING = { yoghurt: 'yogurt', flavoured: 'flavour', flavored: 'flavour', flavor: 'flavour', lite: 'light', sml: 'small', lge: 'large', med: 'medium', teenage: 'teen', teens: 'teen', kids: 'kid', mens: 'men', womens: 'women', strawberries: 'strawberry' };
/** Singular/plural and common spelling variants count as the same word. */
export const stem = (t) => SPELLING[t] || t.replace(/ies$/, 'y').replace(/(ch|sh|x|ss|z|o)es$/, '$1').replace(/([^su])s$/, '$1');

/**
 * 0..1. Brand and size words are left out (they are compared separately) and word order is ignored.
 * The higher of:
 *  - word overlap, where "tomato"/"tomatoes" and "yoghurt"/"yogurt" count as the same word
 *    (scored like matching does: shared words / all words, +0.2 when one name only adds words, capped at 0.95)
 *  - letter-pair overlap of the sorted words, which forgives other small spelling differences
 */
export function nameSimilarity(a, b) {
  const ta = nameTokens(a.name, a.brand), tb = nameTokens(b.name, b.brand);
  const A = new Set(ta.map(stem)), B = new Set(tb.map(stem));
  let words = 0;
  if (A.size && B.size) {
    const inter = [...A].filter((x) => B.has(x)).length;
    words = inter / (A.size + B.size - inter);
    if (words < 1 && (inter === A.size || inter === B.size)) words = Math.min(0.95, words + 0.2);
  }
  const letters = dice([...ta].sort().join(' '), [...tb].sort().join(' '));
  return Math.round(Math.max(words, letters) * 1000) / 1000;
}

// Words that name a flavour, scent, colour or variety. Different ones on each side = different products.
const VARIETY = new Set(`apple banana strawberry blueberry berry raspberry blackberry cherry mango lemon lime orange mandarin peach
 pineapple coconut passionfruit grape watermelon pear apricot plum cranberry pomegranate kiwi tropical
 vanilla chocolate choc caramel toffee honey mint peppermint pistachio hazelnut almond peanut cookie cocoa coffee mocha
 cheese cheddar bacon chicken beef lamb pork kangaroo tuna salmon fish turkey liver duck prawn ham salami
 garlic onion tomato bbq barbecue chilli chili sweet sour salt salted vinegar pepper herb lemongrass ginger
 rose lavender jasmine blossom aloe cucumber eucalyptus sandalwood musk ocean
 red green blue black white pink gold silver purple yellow grey brown`.split(/\s+/).filter(Boolean));
// Words that make a different version of the same line on their own ("Panadol" vs "Panadol Extra").
const VERSION = new Set(`extra max ultra forte advanced zero diet decaf free sugarfree goat soy oat lactose
 barista baby infant toddler kid teen junior men women senior puppy kitten
 sensitive gentle mild strong hot spicy unsalted wholemeal multigrain light`.split(/\s+/).filter(Boolean));
// "free" alone ("Fragrance Free", "Grain Free") is too common to count as a version.
VERSION.delete('free');

/** Words only one name has, after stemming. */
function uniqueWords(a, b) {
  const A = new Set(nameTokens(a.name, a.brand).map(stem)), B = new Set(nameTokens(b.name, b.brand).map(stem));
  return [[...A].filter((x) => !B.has(x)), [...B].filter((x) => !A.has(x))];
}

/** Why two names look like different variants, or null. */
export function variantConflict(a, b) {
  const [ua, ub] = uniqueWords(a, b);
  const va = ua.filter((w) => VARIETY.has(w)), vb = ub.filter((w) => VARIETY.has(w));
  if (va.length && vb.length) return `${va[0]} vs ${vb[0]}`;
  const xa = ua.find((w) => VERSION.has(w)), xb = ub.find((w) => VERSION.has(w));
  if (xa || xb) return xa && xb ? `${xa} vs ${xb}` : `only one is "${xa || xb}"`;
  return null;
}

/**
 * { hint: 'same' | 'different' | 'unsure', why, name }
 * sim: { shape, colour } of the two photos when the review has compared them, else null.
 */
export function matchHint(a, b, sim = null) {
  const name = nameSimilarity(a, b);
  const conflict = variantConflict(a, b);
  if (conflict) return { hint: 'different', why: conflict, name };
  if (sim && sim.shape < 0.6 && sim.colour < 0.8) return { hint: 'unsure', why: 'photos look different', name };
  if (name >= 0.8) return { hint: 'same', why: `names ${Math.round(name * 100)}% alike`, name };
  if (sim && sim.shape >= 0.9 && sim.colour >= 0.95 && name >= 0.6) return { hint: 'same', why: 'photos nearly identical', name };
  return { hint: 'unsure', why: `names ${Math.round(name * 100)}% alike`, name };
}
