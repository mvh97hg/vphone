const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');

module.exports = function testPhoneBehavior() {
  const js = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'ui', 'phone-widget.js'), 'utf8');
  const core = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'core', 'phone-core.js'), 'utf8');
  const versionJs = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'version.js'), 'utf8');

  assert.match(js, /#formatBillsec\(/);
  assert.match(js, /#getRecentCallStatus\(/);
  assert.match(js, /#clearAllRecents\(/);
  assert.match(js, /#clearAllContacts\(/);
  assert.match(js, /#deleteRecentGroup\(/);
  assert.match(js, /ItemType !== "CDR"/);
  assert.match(js, /call_busy/);
  assert.match(js, /you_missed_a_call/);
  assert.match(js, /call_noanswer/);
  assert.match(js, /#groupRecents\(/);
  assert.match(js, /Consecutive same contact/);
  assert.match(core, /userAgentString:\s*getSipUserAgentString\(/);
  assert.match(core, /from\s+["']\.\.\/version\.js["']/);
  assert.match(versionJs, /formatBuildVersion/);
  assert.match(versionJs, /getSipUserAgentString/);
  assert.match(versionJs, /VPhone\//);
  assert.match(versionJs, /__VPHONE_BUILD_VERSION__/);
  const embedBuild = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'build-embedded-ui.js'),
    'utf8'
  );
  assert.match(embedBuild, /__VPHONE_BUILD_VERSION__/);
  assert.match(embedBuild, /formatBuildVersion/);
  const desktopBuild = fs.readFileSync(
    path.join(__dirname, '..', '..', 'desktop', 'electron', 'scripts', 'build-desktop.cjs'),
    'utf8'
  );
  assert.match(desktopBuild, /__VPHONE_BUILD_VERSION__/);
  assert.match(core, /sessionDescriptionHandlerOptionsReInvite/);
  assert.match(core, /hold:\s*wantHold/);
  assert.match(core, /_preserveIceCredentials/);
  // Re-INVITE must not wait forever (timeout 0) when gathering restarts after
  // hold direction change — first Hold never sends; next click finally does.
  assert.match(core, /_holdIceGatheringTimeoutMs/);
  assert.match(core, /_restoreTransceiverHoldDirection/);
  assert.match(core, /_holdRenegotiationSucceeded/);
  assert.match(js, /#syncHoldButtons/);
  assert.match(js, /#runHoldAction/);
  assert.match(core, /IceStunCheckTimeout/);
  assert.match(core, /sip-0\.21\.2\.min\.js/);
  assert.match(core, /resolveSipDomain/);
  assert.match(core, /getAudioConstraints/);
  assert.match(core, /extraHeaders/);
  assert.match(js, /makeCallFromHost/);
  assert.match(js, /vphone-call/);
  assert.match(js, /vphone-status/);
  assert.match(js, /vphone-credentials-required/);
  assert.match(js, /action === "configure"/);
  assert.match(core, /_extractIncomingHeaders/);
  assert.match(core, /IncomingHeaders/);
  assert.match(core, /ensureMediaAccess/);
  assert.match(core, /mediaStreamFactory/);
  assert.match(core, /streamMatchesConstraints/);
  assert.match(core, /getVideoConstraints/);
  assert.match(core, /sdpOfferHasVideo/);
  assert.match(core, /extractInviteSdp/);
  assert.match(core, /video:\s*sdpOfferHasVideo|video:\s*!!.*sdpOfferHasVideo/);
  assert.match(core, /_applyMuteToAudioSenderOnly|replaceTrack\(null\)/);
  assert.match(core, /session\.cancel/);
  assert.match(core, /_inviteIceGatheringTimeoutMs/);
  assert.match(core, /stopLocalVideoTracks/);
  assert.match(core, /releaseCameraAfterCall/);
  assert.match(core, /releaseMediaAfterCall/);
  assert.match(core, /stopLocalStream/);
  assert.doesNotMatch(core, /_rewarmMicAfterCall/);
  assert.match(core, /switchDevice/);
  // Video switch must not re-open mic (audio: false when kind is videoinput).
  assert.match(core, /mediaKind === "videoinput"[\s\S]{0,400}audio:\s*false/);
  assert.match(js, /#flipVideoCamera/);
  assert.match(js, /replaceTrack/);
  assert.match(js, /facingMode/);
  // Video flip (facingMode): replaceTrack on PC before stopping the previous track.
  const flipBlock = js.match(/async #flipVideoCamera\(\)[\s\S]*?(?=\n  async #runHoldAction)/);
  assert.ok(flipBlock, '#flipVideoCamera block');
  const flipSrc = flipBlock[0];
  const facingIdx = flipSrc.indexOf('facingMode: { ideal: nextFacing }');
  assert.ok(facingIdx >= 0, 'facingMode flip path');
  const facingTail = flipSrc.slice(facingIdx);
  assert.ok(
    facingTail.indexOf('replaceTrack') < facingTail.indexOf('currentTrack.stop'),
    'replaceTrack before currentTrack.stop in facingMode path',
  );
  // MediaManager defers stopping old video until PhoneCore commits after replaceTrack.
  assert.match(core, /videoSwitch:\s*\{\s*nextVideo,\s*previousTracks/);
  assert.match(core, /#commitVideoDeviceSwitch/);
  // Incoming camera probe must not apply after answer / connect.
  assert.match(js, /incomingProbeId/);
  assert.match(js, /#isIncomingProbeActive/);
  const phoneCss = fs.readFileSync(
    path.join(__dirname, '..', '..', 'src', 'ui', 'styles', 'phone-ui.css'),
    'utf8'
  );
  assert.match(phoneCss, /phoneModalOpen\.hasVideoCall #actionArea\.configOverlayPane/);
  assert.match(js, /disablePictureInPicture/);
  assert.match(js, /#restoreIdleUi/);
  assert.match(js, /releaseMediaAfterCall/);
  assert.match(js, /ensureMediaAccess/);
  assert.match(js, /data-role=['"]remote-media['"]/);
  assert.match(js, /data-role=['"]remote-video['"]/);
  assert.match(js, /vphoneMediaLayer/);
  assert.match(js, /clearMedia/);
  assert.match(js, /vphoneVideoCallScreen/);
  assert.match(js, /vphoneVideoPip/);
  assert.match(js, /cameraWasOnBeforeHold/);
  assert.match(js, /#renderActiveVideoCall|#renderVideoCallProgress/);
  assert.match(js, /callVideoHold|vphoneVideoHold/);
  // Audio path unchanged
  assert.match(js, /line-1-btn-ShowNumpad/);
  assert.match(js, /callBlindTransfer|EnableTransfer/);
  // Video GUM must stay in the click activation chain (no Promise.resolve().then deferral).
  assert.match(js, /transient activation|user-activation/);
  assert.doesNotMatch(js, /Promise\.resolve\(\)\s*\.then\(\s*\(\)\s*=>\s*fn\(\)/);
  assert.match(core, /sipCallerFromInvitation/);
  assert.match(core, /assertedIdentity \|\| invitation\?\.remoteIdentity/);
  assert.match(core, /uri\?\.user/);
  assert.match(js, /headers: call\.headers/);
  assert.match(js, /number: call\.number/);
  assert.match(js, /window\.VPhoneDesktop/);
  assert.match(js, /persistSipPassword/);
  // Electron account persistence is localStorage (+ safeStorage); do not mirror PasswordType=plain into config.json.
  assert.doesNotMatch(js, /savePhoneAccount/);
  assert.match(js, /PasswordType === ["']ha1["']/);
  assert.match(js, /sdk\.core\?\.config/);
  assert.match(core, /_intentionallyUnregistered/);
  assert.match(core, /_disposeUserAgent/);
  assert.match(core, /_uaBoundFingerprint/);
  assert.match(core, /_recycleTransport/);
  assert.match(core, /_wireTransportRecovery/);
  assert.match(core, /keepAliveInterval/);
  assert.match(core, /reconnectionAttempts/);
  assert.match(core, /register-failed/);
  assert.match(core, /status: "offline"/);
  assert.match(js, /hydrateSecrets/);
  assert.match(js, /#startRingtone/);
  assert.match(js, /#loadDialpadToggles/);
  assert.match(js, /#saveDialpadToggles/);
  assert.match(js, /DialpadToggles/);
  assert.match(js, /#bindDialpadTogglesSync|#applyDialpadTogglesUi/);
  assert.match(js, /addEventListener\(\s*["']storage["']/);
  assert.match(js, /EnableSettings/);
  assert.match(js, /EnableNotifications/);
  assert.match(js, /EnableRecordAllCalls/);
  assert.match(js, /EnableFreeDial/);
  assert.match(js, /EnableBuddies/);
  assert.match(js, /notification-click/);
  assert.match(js, /#focusBrowserWindow|focusBrowserWindow|topWin\.focus|window\.top/);
  assert.match(js, /ensurePermission/);
  assert.match(js, /#SettingsMenu/);
  assert.match(js, /settingsButtonVisible/);
  assert.match(js, /showSettingsButton/);
  assert.match(js, /prepareSipPasswordForStorage/);
  assert.match(js, /normalizePhoneConfig/);
  assert.equal(js.includes("HideSettingsButton"), false);
  assert.equal(js.includes("EnableNotificationSettings"), false);
  assert.equal(js.includes("NotificationsActive"), false);
  assert.equal(/\bSettingsButton\b/.test(js), false);
  assert.equal(js.includes("HideRecordAllCallsButton"), false);
  assert.equal(js.includes("DisableFreeDial"), false);
  assert.match(js, /Ringtone is always enabled/);
  assert.match(js, /NoiseSuppression/);
  assert.match(js, /Missing SIP configuration/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'sdk', 'tab-leader.js'), 'utf8'), /hasLiveSipRegistration/);
  const sipAuth = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'sdk', 'sip-auth.js'), 'utf8');
  assert.match(sipAuth, /computeHa1/);
  assert.match(sipAuth, /authorizationHa1/);
  // Plain passwords must stay plain — HA1(domain) breaks Asterisk realm="asterisk".
  assert.match(sipAuth, /WWW-Authenticate realm/);
  assert.match(sipAuth, /return normalized;/);
  assert.match(core, /sipAuthorizationOptions/);
  assert.match(core, /status:\s*["']registering["']/);
  assert.match(core, /401 Unauthorized/);
  // Do not treat WSS Port 443 as a SIP failure code.
  assert.doesNotMatch(core, /\\b\(\[4-5\]\\d\{2\}\)\\b/);
  const phoneSdk = fs.readFileSync(
    path.join(__dirname, '..', '..', 'src', 'sdk', 'phone-sdk.js'),
    'utf8'
  );
  assert.match(phoneSdk, /clearStoredSipPassword/);
  assert.match(phoneSdk, /credentials-invalid/);
  assert.match(phoneSdk, /ha1-migration/);
  assert.match(phoneSdk, /digest-rejected/);
  assert.match(js, /autocomplete=["']new-password["']/);
  // In-call keypad sends DTMF immediately; prefer audio RTCDTMFSender, then SIP INFO.
  assert.match(core, /async sendDTMF\(/);
  assert.match(core, /_sendRtpDtmf\(/);
  assert.match(core, /insertDTMF\(/);
  assert.match(core, /getSenders\(/);
  assert.match(core, /application\/dtmf-relay/);
  assert.match(core, /requestOptions:\s*\{/);
  assert.match(core, /content:\s*`Signal=\$\{signal\}/);
  assert.doesNotMatch(
    core,
    /session\.info\(\s*\{\s*contentType:\s*["']application\/dtmf-relay["']/,
  );
  assert.match(js, /callDtmfDigit/);
  assert.match(js, /data-dtmf-digit/);
  assert.match(js, /#enqueueDtmfDigit\(/);
  assert.match(js, /#bindDtmfKeyboard\(/);
  assert.match(js, /sdk\.sendDTMF\(tone\)/);

  const ringtone = path.join(__dirname, '..', '..', 'src', 'ui', 'media', 'Ringtone.mp3');
  assert.equal(fs.existsSync(ringtone), true, 'default Ringtone.mp3 must exist');

  assert.match(js, /answerWithVoice/);
  assert.match(js, /answerVideoCall/);
  assert.match(js, /incomingVideo/);
  assert.match(js, /noCameraAnswerHint/);
  assert.match(js, /callAnswerVoice/);
  assert.match(js, /callAnswerVideo/);
  assert.match(js, /vphoneAnswerVideo/);
  assert.match(js, /Trả lời thoại/);
  assert.match(js, /#probeCameraUsable|probeCameraUsable/);
  assert.match(core, /setLocalVideoEnabled/);
  assert.match(core, /localVideoEnabled/);
  assert.match(js, /#refreshLocalVideoPreview/);
  assert.match(js, /videoOnlyPreviewStream/);
  // Incoming video: show video answer while probing; voice only when cameraUsable === false.
  assert.match(js, /cameraUsable === false/);
  // Mute must not disable gUM audio track.enabled (freezes sibling video/PiP).
  assert.match(core, /_applyMuteToAudioSenderOnly/);
  assert.match(core, /replaceTrack\(null\)/);
  // Outbound video must hard-fail without live camera tracks (no voice fallback).
  assert.match(js, /Camera permission required/);
  assert.match(js, /#requestMediaForCall/);
};
