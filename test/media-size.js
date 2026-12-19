'use strict';
const assert = require('node:assert/strict');
const { sizeOf, playlistDuration, fillDuration } = require('../src/main/media-size');
const axios = require('axios');
const playlist = '#EXTM3U\n#EXTINF:5.5,\na.ts\n#EXTINF:4.5,\nb.ts\n';
assert.equal(playlistDuration(playlist), 0);
assert.equal(playlistDuration(playlist + '#EXT-X-ENDLIST'), 10);
assert.equal(sizeOf({ filesize: 123, filesize_approx: 456, tbr: 100 }, 10), 123);
assert.equal(sizeOf({ filesize_approx: 456 }, 10), 456);
assert.equal(sizeOf({ vbr: 1000, abr: 128 }, 10), 1410000);
assert.equal(sizeOf({ tbr: 1000 }), 0);
assert.equal(sizeOf({}, 10), 0);
const info = { formats: [{ url: 'https://example.org/video.m3u8?tag=1?token=sample', tbr: 2000 }] };
axios.get = async () => ({ data: playlist + '#EXT-X-ENDLIST' });
fillDuration(info).then(() => {
  assert.equal(sizeOf(info.formats[0], info.duration), 2500000);
  console.log('Size calculations and HLS duration passed');
});
