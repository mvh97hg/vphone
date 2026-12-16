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
  assert.match(core, /streamHasMediaKinds/);
  assert.match(core, /syncPreferredFromStream/);
  assert.match(core, /streamMatchesConstraints/);
  assert.match(core, /preferredDeviceIds\?\.videoinput|preferredCam/);
  assert.match(core, /deviceId:\s*\{\s*exact:\s*camId\s*\}|deviceId:\s*\{\s*exact:\s*micId\s*\}/);
  assert.match(js, /#preferPhysicalCameraIfNeeded/);
  assert.match(js, /#startCallAudioMeters/);
  assert.match(js, /vphoneCallAudioMeters/);
  assert.match(js, /switchSelectedDevice\(["']videoinput["']/);
  assert.match(core, /getVideoConstraints/);
  assert.match(core, /sdpOfferHasVideo/);
  assert.match(core, /extractInviteSdp/);
  assert.match(core, /video:\s*sdpOfferHasVideo|video:\s*!!.*sdpOfferHasVideo/);
  assert.match(core, /_applyMuteToAudioSenderOnly/);
  assert.match(core, /_findAudioSender/);
  assert.match(core, /_findVideoSender/);
  assert.match(core, /_senderIsAudio/);
  // Mute must gate audio track.enabled only — never replaceTrack video / never stop camera.
  assert.match(core, /track\.enabled = wantSend/);
  assert.match(core, /Mute audio send path only|never touch video/);
  // Factory must reuse A+V on audio-only renegotiation (hold) — supersets OK.
  assert.match(core, /Supersets are OK|superset OK/);
  assert.doesNotMatch(core, /Audio-only request must not keep a live camera track/);
  // After mic mute, never treat a track-less audio sender as the video sender.
  assert.doesNotMatch(core, /!s\.track && !s\.dtmf/);
  // Local PiP uses cloned video track (mute/stop on send track must not kill preview).
  assert.match(js, /bindLocalPipElement|track\.clone|_vphonePipClone/);
  assert.match(core, /Clone so PC\/GUM stop|_vphonePipClone/);
  assert.match(core, /session\.cancel/);
  // Inbound ringing must reject Invitation — never prefer cancel() over reject().
  assert.match(core, /isInvitation/);
  assert.match(core, /typeof session\.accept === ["']function["']/);
  const hangupBlock = core.match(/hangup\(\)\s*\{[\s\S]*?\n  (?:async )?[a-zA-Z_]/);
  assert.ok(hangupBlock, "hangup() block");
  const hangupSrc = hangupBlock[0];
  const invitationIdx = hangupSrc.indexOf("isInvitation");
  const cancelIdx = hangupSrc.indexOf("session.cancel");
  assert.ok(invitationIdx >= 0 && cancelIdx > invitationIdx, "Invitation.reject before Inviter.cancel in hangup");
  assert.match(core, /_inviteIceGatheringTimeoutMs/);
  assert.match(core, /stopLocalVideoTracks/);
  assert.match(core, /releaseCameraAfterCall/);
  assert.match(core, /releaseMediaAfterCall/);
  assert.match(core, /stopLocalStream/);
  assert.doesNotMatch(core, /_rewarmMicAfterCall/);
  // Idle warm must only prompt for permission — never keep live mic tracks.
  // Must not stopLocalStream (destroys in-call GUM) and must no-op while session active.
  assert.match(core, /async warmMedia\(/);
  const warmBlock = core.match(/async warmMedia\([\s\S]*?(?=\n  async |\n  [a-zA-Z_]+\()/);
  assert.ok(warmBlock, 'warmMedia block');
  assert.match(warmBlock[0], /if\s*\(\s*this\.session\s*\)\s*return/);
  assert.match(warmBlock[0], /track\.stop/);
  assert.doesNotMatch(warmBlock[0], /stopLocalStream\s*\(/);
  assert.match(warmBlock[0], /Permission only|permission only|do not hold|never keep|NEVER touch/i);
  assert.match(core, /switchDevice/);
  // Video switch must not re-open mic (audio: false) and uses exact deviceId.
  assert.match(core, /audio:\s*false[\s\S]{0,120}deviceId:\s*\{\s*exact:\s*wantId\s*\}/);
  // In-call camera switch is stop-first + exact (no soft ideal reopen).
  assert.match(core, /Stop-first \+ exact only|exact:\s*wantId/);
  assert.match(core, /#restoreSendTracksAfterResume|enableReceiverTracks/);
  // Hold must not disable receiver.track.enabled (web loses remote video after resume).
  assert.doesNotMatch(core, /getReceivers\(\)[\s\S]{0,220}receiver\.track\.enabled/);
  assert.match(js, /replaceTrack/);
  // Camera-off must detach sender (replaceTrack null) so peer gets mute → gray.
  assert.match(core, /_syncVideoSenderAttachment|replaceTrack\(null\)/);
  // Remote gray must not use short "still image" stall to pause video.
  assert.doesNotMatch(js, /stalledMs\s*>\s*1500/);
  assert.match(core, /videoSwitch:\s*\{\s*nextVideo,\s*previousTracks/);
  assert.match(core, /#commitVideoDeviceSwitch/);
  // In-call device picks must not persist into Settings / next-call prefs.
  assert.match(core, /callDeviceIds|clearCallDeviceOverrides|persist:\s*false|persist !== false/);
  assert.match(js, /persist:\s*false/);
  assert.match(js, /#resyncMediaDevicesFromBrowser|#startMediaPermissionWatch/);
  assert.match(js, /devicechange|permissions/);
  // In-call tab shell: shared bar, no flip, device settings title, hide Conference from widget UI.
  assert.match(js, /#incallControlBarHtml|#setInCallTab/);
  assert.match(js, /settingsIconSvg/);
  assert.match(js, /deviceSettings/);
  assert.match(js, /callDeviceSettings/);
  assert.doesNotMatch(js, /callVideoFlip/);
  assert.doesNotMatch(js, /#flipVideoCamera/);
  assert.match(js, /Hide Conference from widget UI/);
  const activeCallBlock = js.match(/#renderActiveCall\(\)[\s\S]*?#renderActiveVideoCall\(\)[\s\S]*?#cacheVideoInputCount/)?.[0] || "";
  assert.doesNotMatch(activeCallBlock, /callConference/);
  // Shell unify: shared bottom bar order, compact panels, upward device menus.
  assert.match(js, /vphoneInCallDeviceSelect/);
  assert.match(js, /vphoneInCallDeviceMenu|vphoneInCallDeviceOption/);
  assert.match(js, /_incallDeviceChoices|data-device-choice/);
  assert.match(js, /data-device-kind/);
  assert.doesNotMatch(js, /vphoneInCallDeviceItem/);
  const controlBarHtml = js.match(/#incallControlBarHtml\([\s\S]*?#incallTabPanelsHtml/)?.[0] || "";
  assert.match(controlBarHtml, /ShowNumpad[\s\S]*callMute[\s\S]*callHold/);
  const tabPanelsHtml = js.match(/#incallTabPanelsHtml\([\s\S]*?#setInCallTab/)?.[0] || "";
  assert.doesNotMatch(tabPanelsHtml, /callCloseOverlay|callCloseDtmf|vphoneDtmfTitle|transferPopupTitle/);
  assert.doesNotMatch(activeCallBlock, /vphoneInCallPanel/);
  // Transfer typing must not open DTMF; hangup matches other ctrl sizes in CSS.
  assert.match(js, /#isEditableKeyTarget/);
  assert.match(js, /Chuyển cuộc gọi/);
  assert.doesNotMatch(tabPanelsHtml, /fa-reply|searchClean/);
  assert.match(js, /Nhập số cần chuyển/);
  const phoneConfig = fs.readFileSync(
    path.join(__dirname, '..', '..', 'src', 'sdk', 'phone-config.js'),
    'utf8'
  );
  assert.match(phoneConfig, /width:\s*["']280px["']/);
  // Mid-call device switch must push tracks / sink onto the live call.
  assert.match(core, /#applyAudioInputToCall|#applyAudioOutputDevice/);
  // Camera switch: hard-release every local video handle, wait idle, GUM exact only.
  assert.match(core, /#releaseAllLocalVideoForSwitch|#releaseLocalPipPreview/);
  assert.match(core, /#waitForLocalVideoIdle|#detachVideoSenderForSwitch/);
  assert.match(core, /#purgeSdhLocalVideoTracks|#syncSdhLocalVideoTrack/);
  assert.match(core, /_videoSwitchInProgress/);
  assert.match(core, /deviceId:\s*\{\s*exact:\s*wantId\s*\}/);
  assert.match(core, /Camera switch opened wrong device/);
  // No early remember-only return for video when localStream is missing mid-switch.
  assert.match(core, /Video switch must open even without localStream/);
  assert.match(js, /clearLocalPipElement/);
  // PiP clear must only stop the clone — never stop() srcObject (may be send track).
  assert.match(js, /Only stop the PiP clone|_vphonePipClone\?\.stop/);
  assert.match(js, /_videoSwitchInProgress/);
  // Incoming camera probe must not apply after answer / connect.
  assert.match(js, /incomingProbeId/);
  assert.match(js, /#isIncomingProbeActive/);
  // User reject on inbound ring uses sdk.reject(603), not hangup-only.
  assert.match(js, /statusCode:\s*603/);
  assert.match(js, /reasonPhrase:\s*["']Decline["']/);
  // Electron/desktop dial field must be clickable (not forced readonly).
  assert.match(js, /#dialInputSuppressesSoftKeyboard/);
  assert.match(js, /removeAttribute\(\s*["']readonly["']\s*\)/);
  assert.match(js, /window\.VPhoneDesktop/);
  const phoneCss = fs.readFileSync(
    path.join(__dirname, '..', '..', 'src', 'ui', 'styles', 'phone-ui.css'),
    'utf8'
  );
  assert.match(phoneCss, /vphoneInCallShell/);
  assert.match(phoneCss, /vphoneInCallDeviceSelect/);
  assert.match(phoneCss, /vphoneInCallDeviceMenu/);
  assert.match(phoneCss, /bottom:\s*calc\(100%/);
  assert.match(phoneCss, /isLocalCameraOff/);
  assert.match(js, /isLocalCameraOff/);
  // Camera-off PiP must blank <video> (disabled tracks paint black over CSS gray).
  assert.match(js, /srcObject\s*=\s*null/);
  assert.match(phoneCss, /isLocalCameraOff[\s\S]{0,160}var\(--app-bg/);
  assert.match(phoneCss, /vphoneRemoteVideoPaused[\s\S]{0,160}var\(--app-bg/);
  assert.match(phoneCss, /vphoneInCallShell[\s\S]{0,200}var\(--app-bg/);
  // Device switch stays on the live sender — replaceTrack only, no re-INVITE.
  assert.match(core, /#ensureVideoTransceiverSendrecv/);
  assert.doesNotMatch(core, /#renegotiateAfterVideoSwitch/);
  // Never replaceTrack(null) during cam detach — that flips encodings.active=false.
  assert.match(core, /Do NOT replaceTrack\(null\)/);
  assert.match(core, /#forceVideoSenderEncodingActive/);
  assert.match(core, /#ensureOutboundVideoSending|#parkSdhVideoAwayFromSendTrack/);
  assert.doesNotMatch(core, /#armOutboundVideoWatchdog/);
  // Hold resume must repair encodings after replaceTrack(null).
  assert.match(core, /#repairOutboundVideoAfterNegotiate|#ensureOutboundVideoSending/);
  assert.match(core, /#outboundVideoLooksHealthy/);
  assert.match(core, /Never return\/adopt that object/);
  // Widget must not warmMedia mid-call.
  assert.match(js, /!this\.activeCall && !this\.sdk\?\.core\?\.session/);
  assert.match(phoneCss, /user-select:\s*text/);
  assert.match(phoneCss, /phoneModalOpen\.hasVideoCall #actionArea\.configOverlayPane/);
  assert.match(js, /disablePictureInPicture/);
  assert.match(js, /#restoreIdleUi/);
  assert.match(js, /releaseMediaAfterCall/);
  assert.match(js, /ensureMediaAccess/);
  assert.match(js, /data-role=['"]remote-media['"]/);
  assert.match(js, /data-role=['"]remote-video['"]/);
  assert.match(js, /vphoneMediaLayer/);
  assert.match(js, /clearMedia/);
  assert.match(js, /vphoneRemoteVideoPaused|remote-video-paused/);
  assert.match(js, /#watchRemoteVideo|setRemoteVideoPaused/);
  assert.match(js, /isRemoteVideoPaused/);
  // Remote gray must respect track.muted (black frames must not clear overlay).
  assert.match(js, /remoteMuted|t\.muted/);
  assert.doesNotMatch(js, /noVideo:\s*["']|waitingVideo:\s*["']/);
  assert.match(phoneCss, /isRemoteVideoPaused/);
  assert.match(phoneCss, /vphoneRemoteVideoPaused/);
  // Local PiP must stack above actionArea (not trapped in mediaLayer z-index 3).
  assert.match(js, /PiP must be outside #vphoneMediaLayer|data-role=['"]local-media['"]/);
  assert.match(phoneCss, /hasVideoCall[\s\S]{0,200}vphoneLocalVideo[\s\S]{0,120}z-index:\s*60|vphoneVideoPip[\s\S]{0,80}z-index:\s*60/);
  assert.match(js, /#ensureLocalPipAlive|_videoInputDevices/);
  assert.match(js, /bindLocalPipElement|_vphonePipSourceId/);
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
  assert.match(js, /bindLocalPipElement|latestLiveVideoTrack/);
  // Incoming video: show video answer while probing; voice only when cameraUsable === false.
  assert.match(js, /cameraUsable === false/);
  // Mute gates audio via track.enabled only (no replaceTrack null on wrong sender).
  assert.match(core, /_applyMuteToAudioSenderOnly/);
  assert.match(core, /track\.enabled = wantSend/);
  // Outbound video must hard-fail without live camera tracks (no voice fallback).
  assert.match(js, /Camera permission required/);
  assert.match(js, /#requestMediaForCall/);

  // Settings: Calls toggles (no profileName — that stays on extension config).
  assert.doesNotMatch(js, /Settings_ProfileName/);
  assert.match(js, /Settings_EnableVideoCalling/);
  assert.match(js, /Settings_EnableTransfer/);
  // Conference stays host-gated (default off) while 1:1 video is the focus.
  assert.doesNotMatch(js, /Settings_EnableConference/);
  assert.match(js, /callFeatures/);
  // Settings section headings collapse/expand their bodies.
  assert.match(js, /#bindSettingsSectionToggles|bindSettingsSectionToggles/);
  assert.match(js, /settingsSectionCollapsed|data-settings-section/);
};
