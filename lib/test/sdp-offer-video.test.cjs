const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

module.exports = async function testSdpOfferHasVideo() {
  const coreUrl = pathToFileURL(
    path.join(__dirname, '..', '..', 'src', 'core', 'phone-core.js'),
  ).href;
  const { sdpOfferHasVideo, extractInviteSdp } = await import(coreUrl);

  assert.equal(sdpOfferHasVideo(''), false);
  assert.equal(sdpOfferHasVideo('v=0\r\nm=audio 9 RTP/AVP 0\r\n'), false);
  assert.equal(sdpOfferHasVideo('m=video 0 RTP/AVP 96\r\n'), false);
  assert.equal(sdpOfferHasVideo('m=video 9 RTP/AVP 96\r\n'), true);
  assert.equal(
    sdpOfferHasVideo('v=0\r\nm=audio 9 RTP/AVP 0\r\nm=video 49658 RTP/AVP 97\r\n'),
    true,
  );

  const sdp = 'm=video 9 RTP/AVP 96\r\n';
  assert.equal(extractInviteSdp({ body: sdp }), sdp);
  assert.equal(extractInviteSdp({ body: { content: sdp, contentType: 'application/sdp' } }), sdp);
  assert.equal(extractInviteSdp({ request: { body: { content: sdp } } }), sdp);
  assert.equal(extractInviteSdp({ body: { content: '' }, request: { body: sdp } }), sdp);
  assert.equal(sdpOfferHasVideo(extractInviteSdp({ body: { content: sdp } })), true);
};