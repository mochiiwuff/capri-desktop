'use strict';

// Finding the right YouTube video for "the latest video of Bob Lennon" or "episode 6 of ARK by
// Furious Jumper" (no key needed): YouTube's own search page and the channel's videos page, read for the
// videos they list. Pure (fetch comes in as an argument), so it is tested against saved pages.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
// the consent cookie skips Europe's cookie page, which would hide the results
const HEADERS = { 'user-agent': UA, 'accept-language': 'en', cookie: 'CONSENT=YES+1; SOCS=CAI' };

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const squash = (s) => norm(s).replace(/ /g, '');

// the page's data blob
function pageData(html) {
  const start = html.indexOf('ytInitialData = ');
  if (start < 0) return null;
  const from = html.indexOf('{', start);
  let depth = 0;
  let inString = false;
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(html.slice(from, i + 1)); } catch { return null; }
    }
  }
  return null;
}

const text = (t) => t?.simpleText || t?.content || (t?.runs || []).map((r) => r.text).join('') || '';

// Every video (in the order the page lists them) and channel in a data blob
function listed(data) {
  const videos = [];
  const channels = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node.videoRenderer?.videoId) {
      const v = node.videoRenderer;
      const owner = v.ownerText?.runs?.[0];
      videos.push({
        id: v.videoId,
        title: text(v.title),
        channel: owner?.text || '',
        channelId: owner?.navigationEndpoint?.browseEndpoint?.browseId || '',
        live: Boolean((v.badges || []).some((b) => /live/i.test(JSON.stringify(b))) && !v.lengthText),
      });
    } else if (node.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' && node.lockupViewModel.contentId) {
      const l = node.lockupViewModel;
      videos.push({ id: l.contentId, title: text(l.metadata?.lockupMetadataViewModel?.title), channel: '', channelId: '', live: false });
    } else if (node.channelRenderer?.channelId) {
      channels.push({ id: node.channelRenderer.channelId, name: text(node.channelRenderer.title) });
    }
    Object.values(node).forEach(walk);
  };
  walk(data);
  return { videos, channels };
}

async function page(url, fetchFn, signal) {
  const res = await fetchFn(url, { headers: HEADERS, signal: signal || AbortSignal.timeout(8000) });
  const data = pageData(await res.text());
  return data ? listed(data) : { videos: [], channels: [] };
}

const search = (q, fetchFn, filter = '') => page(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}${filter}`, fetchFn);

// The channel that goes by that name: { id, name } or null. Its words all in the channel's name (spaces
// and accents don't matter: "furiousjumper" is "Furious Jumper"), else what YouTube lists first.
async function channelOf(name, fetchFn) {
  const { channels } = await search(name, fetchFn, '&sp=EgIQAg%253D%253D'); // the "channels" filter
  const want = squash(name);
  const exact = channels.find((c) => squash(c.name) === want) || channels.find((c) => squash(c.name).includes(want));
  return exact || channels[0] || null;
}

// The newest video the channel has put up (not a Short, not a live that hasn't happened)
async function latestOf(channel, fetchFn) {
  const { videos } = await page(`https://www.youtube.com/channel/${channel.id}/videos`, fetchFn);
  const v = videos.find((x) => !x.live) || videos[0];
  return v && { ...v, channel: v.channel || channel.name };
}

// The episode among the videos found: its number as an episode number first, then the series' words
function pickEpisode(videos, { episode, series, channel }) {
  const words = norm(series).split(' ').filter((w) => w.length > 1);
  const chan = squash(channel);
  const asEpisode = new RegExp(`(?:^|\\s)(?:ep|episode|episodio|epizod|part|partie|parte|e|s\\d+ ?e|эпизод|серия|серия|folge)\\s*0*${episode}(?:\\s|$)|#\\s*0*${episode}(?:\\s|$)|(?:^|\\s)0*${episode}\\s*(?:eme|e|er|th|st|nd|rd)?\\s*(?:episode|ep)\\b`);
  const otherEpisode = /(?:^|\s)(?:ep|episode|episodio|part|partie|e|#)\s*0*(\d+)(?:\s|$)/;
  const bare = new RegExp(`(?:^|\\s)0*${episode}(?:\\s|$)`);
  let best = null;
  for (const v of videos) {
    const t = norm(v.title);
    let score = 0;
    if (asEpisode.test(t)) score += 6;
    else if (bare.test(t)) score += 2;
    const other = otherEpisode.exec(t);
    if (other && Number(other[1]) !== Number(episode)) score -= 5;
    score += words.filter((w) => t.includes(w)).length;
    if (chan && squash(v.channel).includes(chan)) score += 4;
    if (v.live) score -= 3;
    if (!best || score > best.score) best = { ...v, score };
  }
  return best;
}

// The episode number a title carries ("Ep 6", "#6", "épisode 6", "Partie 6"), or 0
const EP_TOKEN = /(?:^|[\s\-–—|:(\[])(?:ep(?:isode|isodio)?\.?|épisode|part(?:ie|e)?|folge|#|эпизод|серия)\s*0*(\d{1,3})(?=$|[\s\-–—|:)\].!,])/i;
const episodeOf = (title) => Number(EP_TOKEN.exec(String(title || ''))?.[1] || 0);
// The series a title belongs to: what comes before its episode number ("ARK - Ep 6 - Le dino" -> "ARK")
function seriesOf(title) {
  const t = String(title || '');
  const m = EP_TOKEN.exec(t);
  if (!m) return '';
  const before = t.slice(0, m.index).replace(/[\s\-–—|:([]+$/, '').trim();
  return before || t.slice(m.index + m[0].length).replace(/^[\s\-–—|:)\]]+/, '').trim();
}
const describe = (v) => v && { ...v, episode: episodeOf(v.title), series: seriesOf(v.title) };

// A free description ("bob lennon la cité des sables"): the listed video that holds the most of its words
// in its title and channel name, YouTube's own order breaking ties
function pickBest(videos, query) {
  const words = [...new Set(norm(query).split(' ').filter((w) => w.length > 1))];
  let best = null;
  videos.slice(0, 12).forEach((v, i) => {
    const hay = norm(`${v.title} ${v.channel}`);
    const score = words.filter((w) => hay.includes(w)).reduce((n, w) => n + Math.min(w.length, 5), 0) - (v.live ? 3 : 0) - i * 0.01;
    if (!best || score > best.score) best = { ...v, score };
  });
  return best;
}

// { id, title, channel, episode, series } of the video to play, or null.
// req: { query, channel, latest, episode, series }
async function find(req, fetchFn = fetch) {
  return describe(await locate(req, fetchFn));
}

async function locate(req, fetchFn) {
  const { channel: asked = '', latest = false, episode = 0, series = '' } = req;
  const query = String(req.query || [series, asked].filter(Boolean).join(' ')).trim().slice(0, 200);
  if (latest && asked) {
    const channel = await channelOf(asked, fetchFn);
    const video = channel && await latestOf(channel, fetchFn);
    if (video) return video;
  }
  if (episode) {
    const { videos } = await search(`${asked} ${series} episode ${episode}`.trim(), fetchFn);
    const best = pickEpisode(videos, { episode, series, channel: asked });
    if (best && best.score >= 3) return best; // an episode 6 (or the right series on the right channel)
    return null;
  }
  const { videos } = await search(query, fetchFn);
  return pickBest(videos, query);
}

module.exports = { find, pickEpisode, pickBest, episodeOf, seriesOf, listed, pageData, channelOf, latestOf, norm };
