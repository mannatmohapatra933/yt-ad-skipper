// UI stats ko update karne ka reusable function
const updateUI = (skippedCount, timeSaved) => {
    document.getElementById('ad-count').innerText = skippedCount || 0;

    const seconds = timeSaved || 0;
    if (seconds > 60) {
        document.getElementById('time-saved').innerText = `${(seconds / 60).toFixed(1)} mins`;
    } else {
        document.getElementById('time-saved').innerText = `${seconds}s`;
    }
};

// Initial state load karna jab popup open ho
chrome.storage.local.get(['skippedCount', 'timeSaved'], (data) => {
    updateUI(data.skippedCount, data.timeSaved);
});

// Real-time updates update karna jab background ya content script storage change kare
chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace === 'local' && (changes.skippedCount || changes.timeSaved)) {
        chrome.storage.local.get(['skippedCount', 'timeSaved'], (data) => {
            updateUI(data.skippedCount, data.timeSaved);
        });
    }
});

// Checkbox state load aur restore karna jab popup open ho
chrome.storage.local.get(['stealthMode'], (data) => {
    // Default style active rahega (true) agar pehle se state set na ho
    const stealthMode = data.stealthMode !== false;
    document.getElementById('stealth-mode').checked = stealthMode;
});

// User checkbox toggle change event save karna
document.getElementById('stealth-mode').addEventListener('change', (e) => {
    chrome.storage.local.set({ stealthMode: e.target.checked });
});