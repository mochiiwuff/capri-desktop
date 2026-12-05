'use strict';

// "The latest video of X", "episode N of Y by X": reading the request and picking the video.

const test = require('node:test');
const assert = require('node:assert/strict');
const { find, pickEpisode } = require('../src/main/video');

test('parseWatch reads the two examples and other languages', async () => {
  const { parseWatch } = await import('../src/renderer/js/watch.js');
  assert.deepEqual(parseWatch('met moi la dernière video de bob lennon sur YouTube'), { latest: true, channel: 'bob lennon', episode: 0, series: '' });
  assert.deepEqual(parseWatch("met moi l'épisode 6 de la serie ark survival evolved de furious jumper"), { latest: false, channel: 'furious jumper', episode: 6, series: 'ark survival evolved' });
  assert.deepEqual(parseWatch('play the latest video from MrBeast'), { latest: true, channel: 'MrBeast', episode: 0, series: '' });
  assert.deepEqual(parseWatch('play episode 3 of Minecraft Hardcore by Squeezie'), { latest: false, channel: 'Squeezie', episode: 3, series: 'Minecraft Hardcore' });
  assert.deepEqual(parseWatch('pon el último vídeo de Rubius'), { latest: true, channel: 'Rubius', episode: 0, series: '' });
  assert.equal(parseWatch('mets Bohemian Rhapsody sur YouTube'), null);
  assert.equal(parseWatch('ouvre discord'), null);
  assert.equal(parseWatch("mets l'épisode 6"), null);
});

const video = (id, title, channel, extra = {}) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, ownerText: { runs: [{ text: channel, navigationEndpoint: { browseEndpoint: { browseId: `UC_${channel}` } } }] }, lengthText: { simpleText: '20:00' }, ...extra } });
const html = (contents) => `<html><script>var ytInitialData = ${JSON.stringify({ contents })};</script></html>`;
const fakeFetch = (pages) => async (url) => {
  const hit = Object.entries(pages).find(([k]) => url.includes(k));
  return { text: async () => (hit ? hit[1] : '<html></html>') };
};

test('episode: the right number, series and channel win', () => {
  const videos = [
    { id: 'a', title: 'ARK Survival Evolved - Ep 5 - La base', channel: 'Furious Jumper' },
    { id: 'b', title: 'ARK Survival Evolved - Ep 6 - Le dino', channel: 'Furious Jumper' },
    { id: 'c', title: 'ARK Survival Evolved #6', channel: 'Autre Chaîne' },
  ];
  assert.equal(pickEpisode(videos, { episode: 6, series: 'ark survival evolved', channel: 'furious jumper' }).id, 'b');
});

test('find: episode through a search', async () => {
  const pages = { 'results?search_query': html([video('a', 'ARK Survival Evolved - Ep 5', 'Furious Jumper'), video('b', 'ARK Survival Evolved - Episode 6', 'Furious Jumper')]) };
  const v = await find({ channel: 'furious jumper', series: 'ark survival evolved', episode: 6 }, fakeFetch(pages));
  assert.equal(v.id, 'b');
  assert.equal(await find({ channel: 'x', series: 'y', episode: 9 }, fakeFetch({})), null);
});

test('find: the latest video comes from the channel page, not the search', async () => {
  const pages = {
    'sp=EgIQAg': html([{ channelRenderer: { channelId: 'UC123', title: { simpleText: 'Bob Lennon' } } }]),
    '/channel/UC123/videos': html([video('new', 'Ma dernière vidéo', 'Bob Lennon'), video('old', 'Une vieille vidéo', 'Bob Lennon')]),
  };
  const v = await find({ channel: 'bob lennon', latest: true }, fakeFetch(pages));
  assert.equal(v.id, 'new');
  assert.equal(v.channel, 'Bob Lennon');
});
