// "put on the latest video of Bob Lennon", "play episode 6 of ARK Survival Evolved by Furious Jumper":
// what to look for on YouTube, read off your message in the five languages.
// Returns { latest, channel, episode, series } or null (then the other readings get their turn).

const VERB = /(?:^|\s)(?:mets?|met-moi|joue|lance|montre|ouvre|passe|put|play|show|open|start|pon|ponme|toca|reproduce|muestra|abre|coloca|bota|toque|mostra|abra|включи|поставь|покажи|открой)\b/i;
const LATEST = /(?:dernière|derniere|dernier|latest|newest|last|most recent|nouvelle|última|ultima|último|ultimo|recent|последнее|последний|новое)\s+(?:vid[ée]o|vídeo|video|épisode|episode|episodio|видео)\s+(?:de|du|d['’]|from|of|by|par|sur la chaîne|on|del|da|do|от|с канала)\s*(.+)$/i;
const EPISODE = /(?:[ée]pisode|episodio|ep\.?|эпизод|серию|серия)\s*#?\s*(\d{1,3})\s*(?:de la s[ée]rie|de la saison|de|du|d['’]|of the series|of the show|of|from|da s[ée]rie|da|del|de la|из|сериала)?\s*(?:la s[ée]rie\s+|the series\s+|the show\s+|serie\s+|série\s+|сериала\s+)?(.*)$/i;
const BY = /\s+(?:de|du|par|by|from|of|chez|por|da|do|от|на канале)\s+(?!la\b|le\b|les\b|l['’])/gi;
const TAIL = /\s+(?:sur|on|en|no|na|в)\s+youtube\s*[.!?]*$|\s+youtube\s*[.!?]*$|[.!?]+$/i;

const clean = (s) => s.replace(TAIL, '').replace(/^(?:la |le |l['’]|the |une? |chaîne |channel |canal |la chaîne )+/i, '').replace(/[«»“”"]/g, '').trim();

export function parseWatch(text) {
  const s = String(text || '').trim();
  if (!VERB.test(s) || s.split(/\s+/).length > 30) return null;

  const latest = LATEST.exec(s)?.[1];
  if (latest) {
    const channel = clean(latest);
    return channel ? { latest: true, channel, episode: 0, series: '' } : null;
  }

  const ep = EPISODE.exec(s);
  if (ep) {
    const rest = clean(ep[2] || '');
    if (!rest) return null;
    // "ark survival evolved de furious jumper": the last "de" / "by" splits the series from the channel
    let cut = -1;
    let len = 0;
    for (const m of rest.matchAll(BY)) { cut = m.index; len = m[0].length; }
    const series = cut > 0 ? rest.slice(0, cut).trim() : rest;
    const channel = cut > 0 ? clean(rest.slice(cut + len)) : '';
    return series ? { latest: false, channel, episode: Number(ep[1]), series: clean(series) } : null;
  }
  return null;
}
