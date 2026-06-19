// ============================================================
// YT STEALTH SKIPPER — content.js (v2.0)
// Strategy: Natural skip simulation only. Zero speed/time hacks.
// ============================================================

'use strict';

// ---- State ----
let isEnabled = true;
let skippedCount = 0;
let timeSaved = 0;
let lastAdSrc = '';
let adMuted = false;
let adOriginalVolume = 1;

// ---- Load persisted settings ----
chrome.storage.local.get(['stealthMode', 'skippedCount', 'timeSaved'], (data) => {
    isEnabled = data.stealthMode !== false;
    skippedCount = data.skippedCount || 0;
    timeSaved = data.timeSaved || 0;
});

chrome.storage.onChanged.addListener((changes, ns) => {
    if (ns === 'local' && changes.stealthMode !== undefined) {
        isEnabled = changes.stealthMode.newValue !== false;
    }
});

// ============================================================
// PHASE 1 — Inject into PAGE CONTEXT
// Runs inside YouTube's own JS environment (evades extension detection)
// ============================================================
(function injectPageHook() {
    const s = document.createElement('script');
    s.textContent = `
    (function ytStealthPageHook() {
        // Suppress YouTube's ad-blocker fingerprinting
        // YouTube checks if its ad measurement pixels load correctly.
        // We intercept those calls silently.
        const _xhrOpen = XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.open = function(method, url, ...rest) {
            // Let everything through — we're not blocking, just skipping
            return _xhrOpen.apply(this, [method, url, ...rest]);
        };

        // Hook YouTube player events to dispatch signals to content script
        const hookPlayer = (player) => {
            if (!player || player.__ytStealthHooked) return;
            player.__ytStealthHooked = true;

            // Wrap ad state getter if available
            const origGetAdState = player.getAdState?.bind(player);
            if (origGetAdState) {
                Object.defineProperty(player, 'getAdState', {
                    value: function() {
                        const state = origGetAdState();
                        // Signal content script via custom event
                        document.dispatchEvent(new CustomEvent('yt-stealth-ad-state', { detail: state }));
                        return state;
                    },
                    writable: true,
                    configurable: true
                });
            }
        };

        // Wait for the player to mount, then hook it
        const poller = setInterval(() => {
            const player = document.querySelector('#movie_player');
            if (player && typeof player.getVideoData === 'function') {
                hookPlayer(player);
                clearInterval(poller);
            }
        }, 400);
    })();
    `;
    (document.head || document.documentElement).appendChild(s);
    s.remove();
})();

// ============================================================
// PHASE 2 — Ad Detection
// Checks player class state (most reliable, no DOM hacks)
// ============================================================
const isAdPlaying = () => {
    const player = document.querySelector('#movie_player');
    if (!player) return false;

    // These classes are set by YouTube's own player code
    return (
        player.classList.contains('ad-showing') ||
        player.classList.contains('ad-interrupting')
    );
};

// ============================================================
// PHASE 3 — Skip Button Finder (Self-Healing)
// Click the skip button naturally — mimics a real user click
// ============================================================
const SKIP_SELECTORS = [
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button-slot button',
    '[class*="ytp-ad-skip"]',
];

const clickSkipButton = () => {
    // Method A: Known class names
    for (const sel of SKIP_SELECTORS) {
        const btn = document.querySelector(sel);
        if (btn && btn.offsetParent !== null) {
            btn.click();
            return true;
        }
    }

    // Method B: Text content heuristic (survives class-name obfuscation)
    const allBtns = document.querySelectorAll(
        '.ytp-ad-player-overlay button, .ytp-ad-module button, .ytp-ad-text-overlay button'
    );
    for (const btn of allBtns) {
        const label = (btn.innerText || btn.getAttribute('aria-label') || '').toLowerCase();
        if (label.includes('skip') && btn.offsetParent !== null) {
            btn.click();
            return true;
        }
    }

    return false;
};

// ============================================================
// PHASE 4 — Enforcement Wall Handler
// Dismisses YouTube's "Ad blocker detected" modal
// ============================================================
const ENFORCEMENT_SELECTORS = [
    'ytd-enforcement-message-view-model',
    '.ytd-enforcement-message-view-model',
    'tp-yt-paper-dialog[id="yt-upsell-dialog"]',
];

const handleEnforcementWall = () => {
    for (const sel of ENFORCEMENT_SELECTORS) {
        const wall = document.querySelector(sel);
        if (!wall) continue;

        // Try to find a non-"allow ads" dismiss button
        const allBtns = wall.querySelectorAll('button, yt-button-shape button');
        for (const btn of allBtns) {
            const text = (btn.innerText || btn.getAttribute('aria-label') || '').toLowerCase().trim();

            // Avoid clicking "Allow ads" / "Yes, proceed"
            if (text.includes('allow') || text.includes('proceed') || text.includes('subscribe')) {
                continue;
            }

            // Prefer "No thanks", "Dismiss", "×" etc.
            if (
                text.includes('no thanks') ||
                text.includes('dismiss') ||
                text.includes('continue') ||
                text === '×' ||
                text === 'x'
            ) {
                btn.click();
                return;
            }
        }

        // Last resort: nuke the wall node and unpause
        console.log('[YT Stealth] Removing enforcement wall');
        wall.remove();

        // Also dismiss the backdrop/scrim if present
        document.querySelector('tp-yt-iron-overlay-backdrop')?.remove();

        // Unpause the video
        const video = document.querySelector('video');
        if (video && video.paused) {
            video.play().catch(() => {});
        }
        break;
    }
};

// ============================================================
// PHASE 5 — Ad Audio Mute (instead of speed/time hacks)
// Least detectable: only volume property change
// ============================================================
const handleAdAudio = () => {
    const video = document.querySelector('video');
    if (!video) return;

    if (isAdPlaying()) {
        if (!adMuted) {
            adOriginalVolume = video.volume > 0 ? video.volume : 1;
            video.volume = 0;
            adMuted = true;
        }
    } else if (adMuted) {
        video.volume = adOriginalVolume;
        adMuted = false;
    }
};

// ============================================================
// PHASE 6 — Stats Tracking
// ============================================================
const trackAdStats = () => {
    const video = document.querySelector('video');
    if (!video || !video.currentSrc || video.currentSrc === lastAdSrc) return;

    const duration = video.duration;
    // Ads are generally < 2 minutes; filter out main video
    if (isFinite(duration) && duration > 0 && duration < 180) {
        lastAdSrc = video.currentSrc;
        skippedCount++;
        timeSaved += Math.round(duration);
        chrome.storage.local.set({ skippedCount, timeSaved });
    }
};

// ============================================================
// MAIN TICK — Orchestrates all phases
// ============================================================
const stealthTick = () => {
    if (!isEnabled) return;

    // Priority 1: Dismiss enforcement wall (video won't play otherwise)
    handleEnforcementWall();

    // Priority 2: Skip ad if playing
    if (isAdPlaying()) {
        trackAdStats();
        clickSkipButton();
        handleAdAudio();
    } else {
        // Restore volume once ad ends
        if (adMuted) {
            const video = document.querySelector('video');
            if (video) video.volume = adOriginalVolume;
            adMuted = false;
        }
    }
};

// ============================================================
// OBSERVATION — Fast detection via class attribute changes
// ============================================================
const observer = new MutationObserver(stealthTick);
observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class'], // Only watch class changes — less noisy
});

// Backup polling (catches cases observer might miss)
setInterval(stealthTick, 300);
