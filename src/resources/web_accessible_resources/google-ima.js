/*
 * Shomer surrogate for Google's IMA video ad SDK (ima3.js).
 *
 * Video players wait for the SDK before starting the video. This stand-in
 * reports one ad break that finishes the moment it starts, so the player moves
 * straight on to the content.
 */
(function () {
  'use strict';
  if (window.google && window.google.ima && window.google.ima.VERSION) return;

  function noop() {}
  function constant(value) {
    return function () { return value; };
  }
  function methods(target, names, fn) {
    names.forEach(function (name) { target[name] = fn || noop; });
    return target;
  }
  /** { FOO_BAR: 'fooBar' } from 'FOO_BAR', the SDK's naming scheme for events. */
  function camelEnum(names) {
    var out = {};
    names.split(' ').forEach(function (name) {
      out[name] = name.toLowerCase().replace(/_(.)/g, function (_, c) { return c.toUpperCase(); });
    });
    return out;
  }

  function EventHandler() {
    this.listeners = {};
  }
  EventHandler.prototype = {
    addEventListener: function (types, callback, _options, context) {
      var listeners = this.listeners;
      [].concat(types).forEach(function (type) {
        (listeners[type] = listeners[type] || []).push([callback, context]);
      });
    },
    removeEventListener: function (types, callback) {
      var listeners = this.listeners;
      [].concat(types).forEach(function (type) {
        listeners[type] = (listeners[type] || []).filter(function (l) { return l[0] !== callback; });
      });
    },
    dispatch: function (event) {
      var self = this;
      (this.listeners[event.type] || []).slice().forEach(function (l) {
        try {
          if (typeof l[0] === 'function') l[0].call(l[1] || self, event);
          else l[0].handleEvent(event);
        } catch (error) {
          console.error(error);
        }
      });
    },
  };
  function extend(ctor, proto) {
    ctor.prototype = Object.assign(Object.create(EventHandler.prototype), proto);
    ctor.prototype.constructor = ctor;
    return ctor;
  }

  var AdEventType = camelEnum(
    'AD_BUFFERING AD_CAN_PLAY AD_METADATA AD_PROGRESS ALL_ADS_COMPLETED CLICK COMPLETE CONTENT_PAUSE_REQUESTED ' +
    'CONTENT_RESUME_REQUESTED DURATION_CHANGE EXPANDED_CHANGED FIRST_QUARTILE IMPRESSION INTERACTION ' +
    'LINEAR_CHANGED LOADED MIDPOINT PAUSED RESUMED SKIPPABLE_STATE_CHANGED SKIPPED STARTED THIRD_QUARTILE ' +
    'USER_CLOSE VIDEO_CLICKED VIDEO_ICON_CLICKED VIEWABLE_IMPRESSION VOLUME_CHANGED VOLUME_MUTED AD_BREAK_READY LOG'
  );
  AdEventType.COMPLETE = 'complete';
  AdEventType.CLICK = 'click';

  function AdPodInfo() {}
  Object.assign(AdPodInfo.prototype, {
    getAdPosition: constant(1), getIsBumper: constant(false), getMaxDuration: constant(-1),
    getPodIndex: constant(0), getTimeOffset: constant(0), getTotalAds: constant(1),
  });

  function Ad() {}
  Object.assign(Ad.prototype, {
    getAdId: constant(''), getAdPodInfo: function () { return new AdPodInfo(); }, getAdSystem: constant(''),
    getAdvertiserName: constant(''), getApiFramework: constant(null), getCompanionAds: constant([]),
    getContentType: constant(''), getCreativeAdId: constant(''), getCreativeId: constant(''),
    getDealId: constant(''), getDescription: constant(''), getDuration: constant(0), getHeight: constant(0),
    getMediaUrl: constant(null), getMinSuggestedDuration: constant(0), getSkipTimeOffset: constant(-1),
    getSurveyUrl: constant(null), getTitle: constant(''), getTraffickingParameters: constant({}),
    getTraffickingParametersString: constant(''), getUiElements: constant([]), getUniversalAdIds: constant([]),
    getVastMediaBitrate: constant(0), getVastMediaHeight: constant(0), getVastMediaWidth: constant(0),
    getWidth: constant(0), getWrapperAdIds: constant([]), getWrapperAdSystems: constant([]),
    getWrapperCreativeIds: constant([]), isLinear: constant(true), isSkippable: constant(true),
  });

  function AdEvent(type) { this.type = type; }
  AdEvent.prototype = { getAd: function () { return new Ad(); }, getAdData: constant({}) };
  AdEvent.Type = AdEventType;

  function AdError(type, code, vastCode, message, request, context) {
    this.type = type; this.code = code; this.vastCode = vastCode; this.message = message;
    this.request = request; this.context = context;
  }
  AdError.prototype = {
    getErrorCode: function () { return this.code; }, getInnerError: constant(null),
    getMessage: function () { return this.message; }, getType: function () { return this.type; },
    getVastErrorCode: function () { return this.vastCode; },
    toString: function () { return 'AdError ' + this.code + ': ' + this.message; },
  };
  AdError.ErrorCode = {
    ADS_REQUEST_NETWORK_ERROR: 1012, FAILED_TO_REQUEST_ADS: 1005, INVALID_ARGUMENTS: 1101, UNKNOWN_ERROR: 900,
    VAST_EMPTY_RESPONSE: 1009, VAST_LOAD_TIMEOUT: 301, VAST_NO_ADS_AFTER_WRAPPER: 303, VIDEO_PLAY_ERROR: 400,
    VAST_ASSET_NOT_FOUND: 1007, VAST_MEDIA_LOAD_TIMEOUT: 402, UNKNOWN_AD_RESPONSE: 1010, API_ERROR: 1205,
    AUTOPLAY_DISALLOWED: 1205,
  };
  AdError.Type = { AD_LOAD: 'adLoadError', AD_PLAY: 'adPlayError' };

  function AdErrorEvent(error, context) { this.type = 'adError'; this.error = error; this.context = context; }
  AdErrorEvent.prototype = {
    getError: function () { return this.error; },
    getUserRequestContext: function () { return this.context || {}; },
  };
  AdErrorEvent.Type = { AD_ERROR: 'adError' };

  var AdsManager = extend(function AdsManager() {
    EventHandler.call(this);
    this.volume = 1;
  }, {
    collapse: noop, configureAdsManager: noop, discardAdBreak: noop, expand: noop, focus: noop, pause: noop,
    resize: noop, resume: noop, skip: noop, stop: noop, updateAdsRenderingSettings: noop, clicked: noop,
    destroy: function () { this.listeners = {}; },
    getAdSkippableState: constant(false), getCuePoints: constant([0]), getCurrentAd: function () { return new Ad(); },
    getCurrentAdCuePoints: constant([]), getRemainingTime: constant(0),
    getVolume: function () { return this.volume; }, setVolume: function (v) { this.volume = v; },
    init: noop, isCustomClickTrackingUsed: constant(false), isCustomPlaybackUsed: constant(false),
    start: function () {
      var self = this;
      if (this.started) return;
      this.started = true;
      setTimeout(function () {
        ['LOADED', 'AD_BUFFERING', 'CONTENT_PAUSE_REQUESTED', 'STARTED', 'IMPRESSION', 'FIRST_QUARTILE', 'MIDPOINT',
          'THIRD_QUARTILE', 'COMPLETE', 'CONTENT_RESUME_REQUESTED', 'ALL_ADS_COMPLETED'].forEach(function (name) {
          self.dispatch(new AdEvent(AdEventType[name]));
        });
      }, 1);
    },
  });

  function AdsManagerLoadedEvent(manager, context) {
    this.type = 'adsManagerLoaded'; this.manager = manager; this.context = context;
  }
  AdsManagerLoadedEvent.prototype = {
    getAdsManager: function () { return this.manager; },
    getUserRequestContext: function () { return this.context || {}; },
  };
  AdsManagerLoadedEvent.Type = { ADS_MANAGER_LOADED: 'adsManagerLoaded' };

  var settings = methods(
    { getCompanionBackfill: constant('always'), getDisableCustomPlaybackForIOS10Plus: constant(false),
      getFeatureFlags: constant({}), getLocale: constant('en'), getNumRedirects: constant(1),
      getPlayerType: constant(''), getPlayerVersion: constant(''), getPpid: constant(''),
      getVpaidMode: constant(0), isCookiesEnabled: constant(true), isVpaidAdapter: constant(false) },
    ['setAutoPlayAdBreaks', 'setCompanionBackfill', 'setCookiesEnabled', 'setDisableCustomPlaybackForIOS10Plus',
      'setDisableFlashAds', 'setFeatureFlags', 'setLocale', 'setNumRedirects', 'setPlayerType', 'setPlayerVersion',
      'setPpid', 'setSessionId', 'setVpaidAllowed', 'setVpaidMode', 'setIsVpaidAdapter']
  );
  function ImaSdkSettings() {}
  ImaSdkSettings.prototype = settings;
  ImaSdkSettings.CompanionBackfillMode = { ALWAYS: 'always', ON_MASTER_AD: 'on_master_ad' };
  ImaSdkSettings.VpaidMode = { DISABLED: 0, ENABLED: 1, INSECURE: 2 };

  var AdsLoader = extend(function AdsLoader() {
    EventHandler.call(this);
  }, {
    contentComplete: noop,
    destroy: function () { this.listeners = {}; },
    getSettings: constant(settings),
    getVersion: constant('3.638.2'),
    requestAds: function (_request, context) {
      var self = this;
      setTimeout(function () {
        self.dispatch(new AdsManagerLoadedEvent(new AdsManager(), context));
      }, 1);
    },
  });

  function AdDisplayContainer(container) {
    if (!container || !container.appendChild) return;
    var div = document.createElement('div');
    div.style.setProperty('display', 'none', 'important');
    div.style.setProperty('visibility', 'collapse', 'important');
    container.appendChild(div);
  }
  methods(AdDisplayContainer.prototype, ['destroy', 'initialize']);

  function AdsRequest() {}
  methods(AdsRequest.prototype, ['setAdWillAutoPlay', 'setAdWillPlayMuted', 'setContinuousPlayback']);

  function AdsRenderingSettings() {}
  function AdProgressData() {}
  function CompanionAdSelectionSettings() {}
  CompanionAdSelectionSettings.CreativeType = { ALL: 'All', FLASH: 'Flash', IMAGE: 'Image' };
  CompanionAdSelectionSettings.ResourceType = { ALL: 'All', HTML: 'Html', IFRAME: 'IFrame', STATIC: 'Static' };
  CompanionAdSelectionSettings.SizeCriteria = { IGNORE: 'IgnoreSize', SELECT_EXACT_MATCH: 'SelectExactMatch',
    SELECT_NEAR_MATCH: 'SelectNearMatch' };
  function AdCuePoints() {}
  function UniversalAdIdInfo() {}
  methods(UniversalAdIdInfo.prototype, ['getAdIdRegistry', 'getAdIdValue'], constant(''));

  window.google = window.google || {};
  window.google.ima = Object.assign(window.google.ima || {}, {
    AdCuePoints: AdCuePoints, AdDisplayContainer: AdDisplayContainer, AdError: AdError, AdErrorEvent: AdErrorEvent,
    AdEvent: AdEvent, AdPodInfo: AdPodInfo, AdProgressData: AdProgressData, AdsLoader: AdsLoader,
    AdsManager: AdsManager, AdsManagerLoadedEvent: AdsManagerLoadedEvent, AdsRenderingSettings: AdsRenderingSettings,
    AdsRequest: AdsRequest, CompanionAdSelectionSettings: CompanionAdSelectionSettings,
    ImaSdkSettings: ImaSdkSettings, UniversalAdIdInfo: UniversalAdIdInfo, VERSION: '3.638.2',
    OmidAccessMode: { DOMAIN: 'domain', FULL: 'full', LIMITED: 'limited' },
    OmidVerificationVendor: { OTHER: 1, GOOGLE: 9 },
    UiElements: { AD_ATTRIBUTION: 'adAttribution', COUNTDOWN: 'countdown' },
    ViewMode: { FULLSCREEN: 'fullscreen', NORMAL: 'normal' },
    settings: settings,
  });
})();
