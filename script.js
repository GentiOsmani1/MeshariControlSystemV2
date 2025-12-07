import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.128.0/build/three.module.js';
import { GLTFLoader } from 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/jsm/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/jsm/controls/OrbitControls.js';

// ============================================
// GLOBAL FINGER MESHES OBJECT
// ============================================
let fingerMeshes = {
    index: { base: null, mid: null, tip: null },
    middle: { base: null, mid: null, tip: null },
    pinky: { base: null, mid: null, tip: null },
    ring: { base: null, mid: null, tip: null },
    thumb: { base: null, mid: null, tip: null }
};

// Store initial rotations for finger segments
const fingerInitialRotations = new Map();

// ============================================
// MQTT CONNECTION SETUP
// ============================================
const MQTT_CONFIG = {
    host: 'wss://broker.hivemq.com:8884/mqtt',
    options: {
        clientId: 'meshari_' + Math.random().toString(16).substr(2, 8),
        clean: true,
        reconnectPeriod: 1000,
        keepalive: 60
    }
};

let mqttClient = null;

// Connect to HiveMQ Cloud
function connectMQTT() {
    try {
        mqttClient = mqtt.connect(MQTT_CONFIG.host, MQTT_CONFIG.options);

        mqttClient.on('connect', () => {
            // console.log('✅ Connected to HiveMQ Cloud');
            updateConnectionStatus(true);
        });

        mqttClient.on('close', () => {
            // console.log('❌ Disconnected from HiveMQ Cloud');
            updateConnectionStatus(false);
        });

        mqttClient.on('error', (err) => {
            console.error('❌ MQTT Connection Error:', err.message || err);
            updateConnectionStatus(false);
        });

    } catch (error) {
        console.error('❌ Failed to initialize MQTT:', error.message || error);
        updateConnectionStatus(false);
    }
}

// Update connection status indicator
function updateConnectionStatus(connected) {
    const statusElement = document.getElementById('mqttStatus');
    if (!statusElement) return;

    statusElement.textContent = connected ? '🟢 Connected to MQTT' : '🔴 Disconnected';
    statusElement.style.color = connected ? '#00ff00' : '#ff0000';
}

// Call this when page loads - use setTimeout to make it non-blocking
setTimeout(() => {
    try {
        connectMQTT();
    } catch (e) {
        console.error('MQTT initialization failed, but continuing...', e);
    }
}, 100);

// ============================================
// MQTT PUBLISHING FUNCTIONS
// ============================================

// Function to publish joint values to MQTT broker (unified for both sliders and buttons)
function publishJointValue(jointName, value, isRadians = true) {
    if (!mqttClient || !mqttClient.connected) {
        console.log(' Not connected to MQTT broker');
        return;
    }

    let valueToSend;

    if (isRadians) {
        // For sliders: convert degrees to radians
        const valueInRadians = value * (Math.PI / 180);
        valueToSend = valueInRadians.toFixed(4);
    } else {
        // For buttons: send the value directly (180 or 0)
        valueToSend = value.toString();
    }

    // Send as: "JointName", "value"
    const message = '"' + jointName + '", "' + valueToSend + '"';

    mqttClient.publish(
        'meshari/output',              // Topic name
        message,                        // Message payload (plain string)
        { qos: 0 }                      // Quality of Service
    );

    // console.log('Published to MQTT:', message);
}

function publishSliderValue(sliderName, value) {
    // Map human-readable names to custom IDs for MQTT
    const jointNameMap = {
        'Elbow': 'Brryli',
        'Shoulder': 'Krahu',
        'ShoulderBlade': 'Mbajtesi',
        'Biceps': 'Biceps',
        'Forearmlow': 'Forearmlow',
        'Knuckle': 'Knuckle',
        'Palm': 'Palm'
    };

    // Convert slider name to custom ID
    const jointId = jointNameMap[sliderName] || sliderName;
    // Call the unified function with isRadians = true
    publishJointValue(jointId, value, true);
}

function setupFingerButtons() {
    const fingerButtons = document.querySelectorAll('.individual-finger-btn');

    // Finger mapping to MQTT joint names
    const fingerMap = {
        'Move Index': 'Index',
        'Move Middle': 'Middle',
        'Move Ring': 'Ring',
        'Move Pinky': 'Pinky',
        'Move Thumb': 'Thumb',
        'Move Thumb Sideways': 'Thumb1'
    };

    // Track finger states for toggle functionality
    const fingerStates = new Map();

    // Initialize all finger states to 0 (open) by default
    fingerButtons.forEach(button => {
        const fingerName = button.textContent;
        const jointName = fingerMap[fingerName];

        if (!jointName) {
            return;
        }

        // Initialize state to 0 (open) by default
        fingerStates.set(jointName, 0);
    });

    // Initialize all displays to 0° (once after all states are set)
    updateAllFingerDisplays(fingerStates);

    fingerButtons.forEach(button => {
        const fingerName = button.textContent;
        const jointName = fingerMap[fingerName];

        if (!jointName) {
            return;
        }

        button.addEventListener('click', function () {
            // Toggle between 180 and 0 degrees
            const currentState = fingerStates.get(jointName) || 0;
            let newValue;
            if (jointName === 'Thumb1') {
                // Thumb sideways: 0 for open, 60 for closed
                newValue = currentState === 60 ? 0 : 60;
            } else {
                // Other fingers: 0 for open, -90 for closed
                newValue = currentState === -90 ? 0 : -90;
            }

            // Only send command if state is actually changing
            if (newValue !== currentState) {
                // Update state
                fingerStates.set(jointName, newValue);

                // UPDATE FINGER DISPLAY
                // Get the finger key from the button text
                const fingerKey = Object.keys(fingerMap).find(key => fingerMap[key] === jointName);
                if (fingerKey) {
                    // Remove "Move " prefix and convert to lowercase for display function
                    const displayKey = fingerKey.toLowerCase().replace('move ', '').trim();
                    updateFingerValueDisplay(displayKey, newValue);
                }

                // Send the value (isRadians = false because we're sending degrees)
                publishJointValue(jointName, newValue, false);

                // ROTATE ONLY TIP FINGERS (i1_1, m1_1, r1_1, p1_1) like Palm rotates (X-axis) - REVERSED
                // Mid and base segments will move automatically through parent-child hierarchy
                if (jointName === 'Index') {
                    const angleRad = -newValue * (Math.PI / 180); // Reversed
                    if (fingerMeshes.index.tip) {
                        const initial = fingerInitialRotations.get(fingerMeshes.index.tip);
                        if (initial) fingerMeshes.index.tip.rotation.x = initial.x + angleRad;
                        fingerMeshes.index.tip.updateMatrixWorld(true);
                    }
                } else if (jointName === 'Middle') {
                    const angleRad = -newValue * (Math.PI / 180); // Reversed
                    if (fingerMeshes.middle.tip) {
                        const initial = fingerInitialRotations.get(fingerMeshes.middle.tip);
                        if (initial) fingerMeshes.middle.tip.rotation.x = initial.x + angleRad;
                        fingerMeshes.middle.tip.updateMatrixWorld(true);
                    }
                } else if (jointName === 'Ring') {
                    const angleRad = -newValue * (Math.PI / 180); // Reversed
                    if (fingerMeshes.ring.tip) {
                        const initial = fingerInitialRotations.get(fingerMeshes.ring.tip);
                        if (initial) fingerMeshes.ring.tip.rotation.x = initial.x + angleRad;
                        fingerMeshes.ring.tip.updateMatrixWorld(true);
                    }
                } else if (jointName === 'Pinky') {
                    const angleRad = -newValue * (Math.PI / 180); // Reversed
                    if (fingerMeshes.pinky.tip) {
                        const initial = fingerInitialRotations.get(fingerMeshes.pinky.tip);
                        if (initial) fingerMeshes.pinky.tip.rotation.x = initial.x + angleRad;
                        fingerMeshes.pinky.tip.updateMatrixWorld(true);
                    }
                }

                // Apply visual curl for corresponding finger
                const fingerKeyForCurl = Object.keys(fingerMap).find(key => fingerMap[key] === jointName)?.toLowerCase();
                if (fingerKeyForCurl && fingerSegmentsMap.has(fingerKeyForCurl)) {
                    // Convert to boolean: 180 = curled (true), 0 = open (false)
                    let shouldCurl;
                    if (jointName === 'Thumb1') {
                        shouldCurl = newValue === 60;
                    } else {
                        shouldCurl = newValue === -90;
                    }
                    applyFingerCurl(fingerKeyForCurl, shouldCurl, {
                        axis: 'x',
                        angles: [-90, -90, -90]
                    });
                }

                // Visual feedback
                if (jointName === 'Thumb1') {
                    this.classList.toggle('active', newValue === 60);
                } else {
                    this.classList.toggle('active', newValue === -90);
                }
            }
        });
    });

    // Initialize button visual states
    fingerButtons.forEach(button => {
        const fingerName = button.textContent;
        const jointName = fingerMap[fingerName];
        if (jointName) {
            const currentState = fingerStates.get(jointName) || 0;
            if (jointName === 'Thumb1') {
                button.classList.toggle('active', currentState === 60);
            } else {
                button.classList.toggle('active', currentState === -90);
            }
        }
    });

    // NEW: Add Open/Close All buttons functionality
    setupOpenCloseButtons(fingerMap, fingerStates);
}

// ============================================
// FINGER VALUE DISPLAY FUNCTIONS
// ============================================

function updateFingerValueDisplay(fingerKey, value) {
    // Clean up the finger key (remove "move " prefix and trim)
    const cleanKey = fingerKey.toLowerCase().replace('move ', '').trim();

    // Map cleaned finger keys to button indices
    const fingerToIndexMap = {
        'index': 0,     // Move Index
        'middle': 1,    // Move Middle
        'ring': 2,      // Move Ring
        'pinky': 3,     // Move Pinky
        'thumb': 4,     // Move Thumb
        'thumb sideways': 5, // Move Thumb Sideways
        'thumbsideways': 5,  // Alternative
        'thumb1': 5     // MQTT name
    };

    const index = fingerToIndexMap[cleanKey];
    if (index === undefined) {
        console.warn(`Unknown finger key: ${fingerKey} (cleaned to: ${cleanKey})`);
        return;
    }

    // Get all individual finger wrappers
    const fingerWrappers = document.querySelectorAll('.individual-finger-wrapper');
    if (fingerWrappers[index]) {
        const degreeDisplay = fingerWrappers[index].querySelector('.degree-display');
        const radianDisplay = fingerWrappers[index].querySelector('.radian-display');

        if (degreeDisplay) {
            degreeDisplay.textContent = `${value}°`;
        }
        if (radianDisplay) {
            const radianValue = value * (Math.PI / 180);
            radianDisplay.textContent = `${radianValue.toFixed(2)} rad`;
        }
    } else {
        console.warn(`Finger wrapper not found for index: ${index} (key: ${cleanKey})`);
    }
}

// Function to update all finger displays based on current states
function updateAllFingerDisplays(fingerStates) {
    if (!fingerStates) return;

    // Map MQTT joint names to finger keys
    const jointToFingerMap = {
        'Index': 'index',
        'Middle': 'middle',
        'Ring': 'ring',
        'Pinky': 'pinky',
        'Thumb': 'thumb',
        'Thumb1': 'thumb1'
    };

    // Update each finger display
    fingerStates.forEach((value, jointName) => {
        const fingerKey = jointToFingerMap[jointName];
        if (fingerKey) {
            updateFingerValueDisplay(fingerKey, value);
        }
    });
}


// ============================================
// SLIDER CONTROL UTILITY FUNCTIONS
// ============================================

// Disable all sliders during automated movement
let activeSliders = [];

// Disable all sliders during automated movement
function disableAllSliders() {
    if (!activeSliders || activeSliders.length === 0) {
        console.warn('No active sliders found to disable');
        return;
    }
    activeSliders.forEach(slider => {
        slider.disabled = true;
        // Also disable the wrapper for visual feedback
        const wrapper = slider.closest('.slider-wrapper');
        if (wrapper) {
            wrapper.classList.add('disabled');
        }
    });

    // Also disable the reset button
    const resetBtn = document.getElementById('resetSlidersBtn');
    if (resetBtn) {
        resetBtn.disabled = true;
        resetBtn.style.opacity = '0.5';
    }
}

// Enable all sliders after automated movement
function enableAllSliders() {
    if (!activeSliders || activeSliders.length === 0) {
        console.warn('No active sliders found to enable');
        return;
    }

    activeSliders.forEach(slider => {
        slider.disabled = false;
        // Remove disabled wrapper class
        const wrapper = slider.closest('.slider-wrapper');
        if (wrapper) {
            wrapper.classList.remove('disabled');
        }
    });

    // Enable the reset button
    const resetBtn = document.getElementById('resetSlidersBtn');
    if (resetBtn) {
        resetBtn.disabled = false;
        resetBtn.style.opacity = '1';
    }
}

function setupOpenCloseButtons(fingerMap, fingerStates) {
    // Find buttons by their text content
    const allButtons = document.querySelectorAll('.finger-btn');
    let openAllBtn = null;
    let closeAllBtn = null;

    // Find buttons based on their text
    allButtons.forEach(button => {
        const text = button.textContent.trim();
        if (text === 'Open Fingers') {
            openAllBtn = button;
        } else if (text === 'Close Fingers') {
            closeAllBtn = button;
        }
    });

    if (!openAllBtn || !closeAllBtn) {
        console.warn('Open/Close All buttons not found in the HTML');
        return;
    }

    // Get all joint names from fingerMap (excluding thumb sideways for simplicity)
    const fingerJointNames = Object.values(fingerMap).filter(name => name !== 'ThumbSideways');

    openAllBtn.addEventListener('click', function () {
        // Open all fingers to 0°
        // console.log('👐 Opening all fingers (0°)');

        fingerJointNames.forEach(jointName => {
            // Update state to 0 (open)
            fingerStates.set(jointName, 0);

            // Send MQTT value (isRadians = false because we're sending degrees)
            publishJointValue(jointName, 0, false);

            // Apply rotation for Index, Middle, Ring, Pinky - ONLY tip segments (1_1)
            if (jointName === 'Index') {
                if (fingerMeshes.index.tip) {
                    const initial = fingerInitialRotations.get(fingerMeshes.index.tip);
                    if (initial) fingerMeshes.index.tip.rotation.x = initial.x;
                    fingerMeshes.index.tip.updateMatrixWorld(true);
                }
            } else if (jointName === 'Middle') {
                if (fingerMeshes.middle.tip) {
                    const initial = fingerInitialRotations.get(fingerMeshes.middle.tip);
                    if (initial) fingerMeshes.middle.tip.rotation.x = initial.x;
                    fingerMeshes.middle.tip.updateMatrixWorld(true);
                }
            } else if (jointName === 'Ring') {
                if (fingerMeshes.ring.tip) {
                    const initial = fingerInitialRotations.get(fingerMeshes.ring.tip);
                    if (initial) fingerMeshes.ring.tip.rotation.x = initial.x;
                    fingerMeshes.ring.tip.updateMatrixWorld(true);
                }
            } else if (jointName === 'Pinky') {
                if (fingerMeshes.pinky.tip) {
                    const initial = fingerInitialRotations.get(fingerMeshes.pinky.tip);
                    if (initial) fingerMeshes.pinky.tip.rotation.x = initial.x;
                    fingerMeshes.pinky.tip.updateMatrixWorld(true);
                }
            }
        });

        // UPDATE ALL FINGER DISPLAYS TO 0°
        updateAllFingerDisplays(fingerStates);

        // Update individual finger button visual states
        updateIndividualButtonStates(fingerStates, fingerMap);

        this.classList.add('active');
        closeAllBtn.classList.remove('active');
    });

    closeAllBtn.addEventListener('click', function () {
        // Close all fingers to -90° (180° closed position)
        // console.log('🤏 Closing all fingers (-90°)');

        fingerJointNames.forEach(jointName => {
            // Update state to closed (-90 for regular fingers, 60 for Thumb1)
            if (jointName === 'Thumb1') {
                fingerStates.set(jointName, 60);
                publishJointValue(jointName, 60, false);
            } else {
                fingerStates.set(jointName, -90);
                publishJointValue(jointName, -90, false);

                // Apply rotation for Index, Middle, Ring, Pinky - ONLY tip segments (1_1)
                const angleRad = -(-90) * (Math.PI / 180); // Reversed (double negative = positive)

                if (jointName === 'Index') {
                    if (fingerMeshes.index.tip) {
                        const initial = fingerInitialRotations.get(fingerMeshes.index.tip);
                        if (initial) fingerMeshes.index.tip.rotation.x = initial.x + angleRad;
                        fingerMeshes.index.tip.updateMatrixWorld(true);
                    }
                } else if (jointName === 'Middle') {
                    if (fingerMeshes.middle.tip) {
                        const initial = fingerInitialRotations.get(fingerMeshes.middle.tip);
                        if (initial) fingerMeshes.middle.tip.rotation.x = initial.x + angleRad;
                        fingerMeshes.middle.tip.updateMatrixWorld(true);
                    }
                } else if (jointName === 'Ring') {
                    if (fingerMeshes.ring.tip) {
                        const initial = fingerInitialRotations.get(fingerMeshes.ring.tip);
                        if (initial) fingerMeshes.ring.tip.rotation.x = initial.x + angleRad;
                        fingerMeshes.ring.tip.updateMatrixWorld(true);
                    }
                } else if (jointName === 'Pinky') {
                    if (fingerMeshes.pinky.tip) {
                        const initial = fingerInitialRotations.get(fingerMeshes.pinky.tip);
                        if (initial) fingerMeshes.pinky.tip.rotation.x = initial.x + angleRad;
                        fingerMeshes.pinky.tip.updateMatrixWorld(true);
                    }
                }
            }
        });

        // UPDATE ALL FINGER DISPLAYS TO 180°
        updateAllFingerDisplays(fingerStates);

        // Update individual finger button visual states
        updateIndividualButtonStates(fingerStates, fingerMap);

        this.classList.add('active');
        openAllBtn.classList.remove('active');
    });

    // Initialize button active states based on current finger states
    function updateButtonActiveStates() {
        // Check current state of all fingers
        const allOpen = fingerJointNames.every(jointName => {
            const currentState = fingerStates.get(jointName) || 0;
            return currentState === 0;
        });

        const allClosed = fingerJointNames.every(jointName => {
            const currentState = fingerStates.get(jointName) || 0;
            if (jointName === 'Thumb1') {
                return currentState === 60;
            } else {
                return currentState === -90;
            }
        });

        // Update button visual states
        openAllBtn.classList.toggle('active', allOpen);
        closeAllBtn.classList.toggle('active', allClosed);
    }

    // Initial update of button states
    updateButtonActiveStates();

    // Also update button states when individual fingers are toggled
    // We'll modify the updateIndividualButtonStates function to also update open/close buttons
    const originalUpdateIndividualButtonStates = updateIndividualButtonStates;
    updateIndividualButtonStates = function (fingerStates, fingerMap) {
        originalUpdateIndividualButtonStates(fingerStates, fingerMap);
        updateButtonActiveStates();
    };

}
// HELPER FUNCTION: Update individual finger button visual states and displays
function updateIndividualButtonStates(fingerStates, fingerMap) {
    const fingerButtons = document.querySelectorAll('.individual-finger-btn');

    // Map MQTT joint names to finger keys
    const jointToFingerMap = {
        'Index': 'index',
        'Middle': 'middle',
        'Ring': 'ring',
        'Pinky': 'pinky',
        'Thumb': 'thumb',
        'Thumb1': 'thumb1'
    };

    fingerButtons.forEach(button => {
        const fingerName = button.textContent;
        const jointName = fingerMap[fingerName];

        if (jointName && fingerStates.has(jointName)) {
            const state = fingerStates.get(jointName);
            if (jointName === 'Thumb1') {
                button.classList.toggle('active', state === 60);
            } else {
                button.classList.toggle('active', state === -90);
            }

            // Also update the display for this finger
            const fingerKey = jointToFingerMap[jointName];
            if (fingerKey) {
                updateFingerValueDisplay(fingerKey, state);
            }
        }
    });
}

document.addEventListener('DOMContentLoaded', function () {
    setTimeout(() => {
        setupFingerButtons();
    }, 500); // Small delay to ensure UI is ready
});

// ------------------------------------------------------------
// Finger positioning + curling logic (shared across the app)
// ------------------------------------------------------------

export const fingerSegmentsMap = new Map();        // key -> { base, mid, tip }
const segmentInitialRotations = new WeakMap();     // mesh -> { x, y, z }
const segmentInitialQuaternions = new WeakMap();   // mesh -> quaternion
const fingerCurlState = new Map();                 // key -> boolean

export const fingerCurlConfig = {
    default: { axis: 'x', angles: [-90, -90, -90] },  // Changed axis to 'x' and angles to negative 90
    index: { axis: 'x', angles: [-90, -90, -90] },    // Changed axis to 'x' and angles to -90 for all fingers
    middle: { axis: 'x', angles: [-90, -90, -90] },   // Changed axis to 'x' and angles to -90 for all fingers
    ring: { axis: 'x', angles: [-90, -90, -90] },     // Changed axis to 'x' and angles to -90 for all fingers
    pinky: { axis: 'x', angles: [-90, -90, -90] },    // Changed axis to 'x' and angles to -90 for all fingers
    thumb: { axis: 'x', angles: [0, 0, 0] }           // Set thumb to 0 to prevent curling
};

export function rememberInitialRotation(segment) {
    if (!segment) return;
    if (!segmentInitialRotations.has(segment)) {
        segmentInitialRotations.set(segment, {
            x: segment.rotation.x,
            y: segment.rotation.y,
            z: segment.rotation.z
        });
    }
    if (!segmentInitialQuaternions.has(segment)) {
        segmentInitialQuaternions.set(segment, segment.quaternion.clone());
    }
}

export function resetSegmentState(segment) {
    if (!segment) return;
    segmentInitialRotations.delete(segment);
    segmentInitialQuaternions.delete(segment);
}

export function registerFingerSegments(segmentsByFinger) {
    Object.entries(segmentsByFinger).forEach(([key, parts]) => {
        // Allow thumb to have no base segment (it's anatomically correct - thumb has 2 phalanges, not 3)
        if (!parts || (!parts.base && key !== 'thumb')) {
            console.warn(`✗ Finger "${key}" missing base segment - cannot register.`);
            return;
        }

        // For thumb without base, use tip as the base for registration
        if (key === 'thumb' && !parts.base && parts.tip) {
            parts.base = parts.tip;
        }

        const normalized = {
            base: parts.base || null,
            mid: parts.mid || null,
            tip: parts.tip || null
        };

        fingerSegmentsMap.set(key, normalized);
        [normalized.base, normalized.mid, normalized.tip].forEach(segment => {
            if (!segment) return;
            resetSegmentState(segment);
            rememberInitialRotation(segment);
        });

        if (!fingerCurlState.has(key)) {
            fingerCurlState.set(key, false);
        }

        const partNames = [
            normalized.base ? normalized.base.name : 'missing-base',
            normalized.mid ? normalized.mid.name : 'missing-mid',
            normalized.tip ? normalized.tip.name : 'missing-tip'
        ].join(', ');

    });
}

export function applyFingerCurl(fingerKey, shouldCurl, customConfig = {}) {
    const segments = fingerSegmentsMap.get(fingerKey);
    if (!segments) {
        console.warn(`Finger "${fingerKey}" not registered - skipping curl.`);
        return;
    }

    const configSource = fingerCurlConfig[fingerKey] || fingerCurlConfig.default;
    const config = {
        axis: (customConfig.axis || configSource.axis || fingerCurlConfig.default.axis).toLowerCase(),
        angles: customConfig.angles || configSource.angles || fingerCurlConfig.default.angles
    };

    const segmentList = [segments.base, segments.mid, segments.tip];
    const axisVec = new THREE.Vector3();
    axisVec[config.axis] = 1;  // Unit vector along the axis

    segmentList.forEach((segment, idx) => {
        if (!segment) return;

        rememberInitialRotation(segment);
        const initialQuat = segmentInitialQuaternions.get(segment);
        if (!initialQuat) {
            console.warn(`Initial quaternion missing for ${segment.name}`);
            return;
        }

        const targetDeg = shouldCurl
            ? (config.angles[idx] ?? config.angles[config.angles.length - 1] ?? 0)
            : 0;
        const radians = THREE.MathUtils.degToRad(targetDeg);

        segment.quaternion.copy(initialQuat);

        const curlQuat = new THREE.Quaternion().setFromAxisAngle(axisVec, radians);
        segment.quaternion.premultiply(curlQuat);  // Apply curl rotation in local space

        segment.updateMatrixWorld(true);

        if (segment.parent) {
            segment.parent.updateMatrixWorld(true);
        }
    });

    // update full chain
    if (segments.base && segments.base.parent) {
        segments.base.parent.updateMatrixWorld(true);
    }
    if (segments.base) segments.base.updateMatrixWorld(true);
    if (segments.mid) segments.mid.updateMatrixWorld(true);
    if (segments.tip) segments.tip.updateMatrixWorld(true);

    fingerCurlState.set(fingerKey, shouldCurl);
}

export function toggleFingerCurl(fingerKey, customConfig = {}) {
    const shouldCurl = !(fingerCurlState.get(fingerKey) || false);
    applyFingerCurl(fingerKey, shouldCurl, customConfig);
}

export function resetAllFingers() {
    fingerSegmentsMap.forEach((_segments, key) => {
        applyFingerCurl(key, false);
    });
}

// ------------------------------------------------------------
// Hand hierarchy discovery + repair logic
// ------------------------------------------------------------

const fingerNameCandidates = {
    index: {
        base: ['Index1_1', 'Index1_1_1', 'Index1'],
        mid: ['Index2_1', 'Index2_1_1', 'Index2'],
        tip: ['Index3_1', 'Index3_1_1', 'Index3']
    },
    middle: {
        base: ['Midle1_1', 'Midle1_1_1', 'Midle1'],
        mid: ['Midle2_1', 'Midle2_1_1', 'Midle2'],
        tip: ['Midle3_1', 'Midle3_1_1', 'Midle3']
    },
    ring: {
        base: ['Ring3_1', 'Ring3_1_1', 'Ring3'],
        mid: ['Ring2_1', 'Ring2_1_1', 'Ring2'],
        tip: ['Ring1_1', 'Ring1_1_1', 'Ring1']
    },
    pinky: {
        base: ['Pinky3_1', 'Pinky3_1_1', 'Pinky3'],
        mid: ['Pinky2_1', 'Pinky2_1_1', 'Pinky2'],
        tip: ['Pinky1_1', 'Pinky1_1_1', 'Pinky1']
    },
    thumb: {
        base: ['Thumb3_1', 'Thumb3_1_1', 'Thumb3'],
        mid: ['Thumb2_1', 'Thumb2_1_1', 'Thumb2'],
        tip: ['Thumb1_1', 'Thumb1_1_1', 'Thumb1']
    }
};

const reparentTemp = {
    worldMatrix: new THREE.Matrix4(),
    parentInverse: new THREE.Matrix4(),
    localMatrix: new THREE.Matrix4(),
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    scale: new THREE.Vector3()
};

export function reparentPreserveWorld(parent, child, label = '') {
    if (!parent || !child || child.parent === parent) return;
    if (wouldCreateCycle(parent, child)) {
        console.warn(`Skipping ${label || 'reparent'} - would create cycle`);
        return;
    }

    const { worldMatrix, parentInverse, localMatrix, position, quaternion, scale } = reparentTemp;

    child.updateMatrixWorld(true);
    parent.updateMatrixWorld(true);

    worldMatrix.copy(child.matrixWorld);
    parentInverse.copy(parent.matrixWorld).invert();
    localMatrix.multiplyMatrices(parentInverse, worldMatrix);
    localMatrix.decompose(position, quaternion, scale);

    if (child.parent) {
        child.parent.remove(child);
    }
    parent.add(child);

    child.position.copy(position);
    child.quaternion.copy(quaternion);
    child.scale.copy(scale);
    child.updateMatrixWorld(true);

    if (label) {
    }
}

export function enforceFingerHierarchy(segments, label = '') {
    if (!segments || !segments.base) return;

    const { base, mid, tip } = segments;
    if (mid) {
        reparentPreserveWorld(base, mid, `${label} mid -> base`);
    }
    if (tip) {
        reparentPreserveWorld(mid || base, tip, `${label} tip -> ${mid ? 'mid' : 'base'}`);
    }
}

export function wouldCreateCycle(parent, child) {
    if (!parent || !child) return false;
    let current = parent;
    while (current) {
        if (current === child) return true;
        current = current.parent || null;
    }
    return false;
}

export function resolveFingerSegments(model) {
    const groups = {};
    Object.entries(fingerNameCandidates).forEach(([finger, parts]) => {
        groups[finger] = {
            base: findSegment(model, parts.base),
            mid: findSegment(model, parts.mid),
            tip: findSegment(model, parts.tip)
        };

        ['base', 'mid', 'tip'].forEach(part => {
            if (!groups[finger][part]) {
                console.warn(`Finger "${finger}" missing ${part} segment.`);
            }
        });
    });
    return groups;
}

function findSegment(model, candidates) {
    for (const candidate of candidates) {
        const found = findMeshByName(model, candidate);
        if (found) return found;
    }
    return null;
}

export function findMeshByName(model, partialName) {
    let bestMatch = null;
    let bestScore = Infinity;
    let bestTypeRank = Infinity;

    const exactLower = partialName.toLowerCase();

    model.traverse(child => {
        if (!child.name) return;
        const childLower = child.name.toLowerCase();
        let score = null;
        if (child.name === partialName) score = 0;
        else if (childLower === exactLower) score = 1;
        else if (childLower.includes(exactLower)) score = 2;
        else if (exactLower.includes(childLower)) score = 3;

        if (score === null) return;
        const typeRank = child.isMesh ? 0 : (child.isBone ? 1 : 2);
        if (score < bestScore || (score === bestScore && typeRank < bestTypeRank)) {
            bestMatch = child;
            bestScore = score;
            bestTypeRank = typeRank;
        }
    });

    return bestMatch;
}

export function ensurePalm(model, explicitPalmName = 'Palm_1') {
    let palm = findMeshByName(model, explicitPalmName);
    if (!palm) {
        palm = findMeshByName(model, 'Palm');
    }
    if (!palm) {
        throw new Error('Palm mesh not found. Provide explicit palm reference.');
    }
    return palm;
}

export function buildFingerHierarchy(model, options = {}) {
    if (!model) throw new Error('Model not provided to buildFingerHierarchy');

    const palm = options.palm || ensurePalm(model, options.palmName || 'Palm_1');
    const segmentGroups = resolveFingerSegments(model);

    Object.entries(segmentGroups).forEach(([label, segments]) => {
        if (!segments || !segments.base) return;
        enforceFingerHierarchy(segments, label);
        reparentPreserveWorld(palm, segments.base, `${label} base -> ${palm.name}`);
    });

    // prime initial rotations for curling logic
    Object.values(segmentGroups).forEach(parts => {
        Object.values(parts).forEach(segment => rememberInitialRotation(segment));
    });

    registerFingerSegments(segmentGroups);
    return segmentGroups;
}

(function () {
    const container = document.getElementById('isaacSimWindow');
    if (!container) {
        console.error('Container not found');
        return;
    }

    // Wait for container to have dimensions
    function initThreeJS() {
        if (container.clientWidth === 0 || container.clientHeight === 0) {
            setTimeout(initThreeJS, 100);
            return;
        }

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(70, container.clientWidth / container.clientHeight, 0.1, 1000);

        // ============================================
        // RENDERER - ISAACSIM GRADE CONFIGURATION
        // ============================================
        const renderer = new THREE.WebGLRenderer({
            antialias: true,
            powerPreference: 'high-performance',
            alpha: false
        });
        renderer.setSize(container.clientWidth, container.clientHeight);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

        // Physical lighting model
        renderer.physicallyCorrectLights = true;
        renderer.outputEncoding = THREE.sRGBEncoding;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.2;

        // Shadow configuration - High quality soft shadows
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.shadowMap.autoUpdate = true;

        // Scene background
        renderer.setClearColor(0x1a1a2e, 1.0);
        scene.background = new THREE.Color(0x1a1a2e);
        scene.fog = new THREE.Fog(0x1a1a2e, 50, 200);

        container.appendChild(renderer.domElement);

        camera.position.set(1, 1, 1);
        camera.lookAt(0, 0, 1);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.05;
        controls.screenSpacePanning = true;
        controls.minDistance = 1.5;
        controls.maxDistance = 3;
        controls.target.set(0, 0.4, 0);

        // ============================================
        // LIGHTING SYSTEM - ISAACSIM GRADE REALISM
        // ============================================

        // 1. HEMISPHERE LIGHT - Simulates sky and ground ambient lighting
        const hemisphereLight = new THREE.HemisphereLight(
            0xffffff,  // Sky color
            0x444444,  // Ground color
            0.4        // Intensity
        );
        hemisphereLight.position.set(0, 20, 0);
        scene.add(hemisphereLight);

        // 2. MAIN KEY LIGHT - Primary directional light with shadows
        const keyLight = new THREE.DirectionalLight(0xffffff, 1.5);
        keyLight.position.set(8, 12, 6);
        keyLight.castShadow = true;

        // High-resolution shadow map for crisp shadows
        keyLight.shadow.mapSize.width = 4096;
        keyLight.shadow.mapSize.height = 4096;

        // Optimized shadow camera frustum
        keyLight.shadow.camera.left = -3;
        keyLight.shadow.camera.right = 3;
        keyLight.shadow.camera.top = 3;
        keyLight.shadow.camera.bottom = -3;
        keyLight.shadow.camera.near = 5;
        keyLight.shadow.camera.far = 30;

        // Shadow quality settings
        keyLight.shadow.bias = -0.0005;
        keyLight.shadow.normalBias = 0.02;
        keyLight.shadow.radius = 2;

        scene.add(keyLight);

        // 3. FILL LIGHT - Soft fill from opposite side
        const fillLight = new THREE.DirectionalLight(0xb3d9ff, 0.6);
        fillLight.position.set(-6, 8, -4);
        fillLight.castShadow = false;
        scene.add(fillLight);

        // 4. RIM LIGHT - Edge definition and depth
        const rimLight = new THREE.DirectionalLight(0x8ab4f8, 0.5);
        rimLight.position.set(-3, 6, -10);
        rimLight.castShadow = false;
        scene.add(rimLight);

        // 5. TOP ACCENT LIGHT - Additional overhead illumination
        const topLight = new THREE.DirectionalLight(0xffffff, 0.4);
        topLight.position.set(0, 15, 0);
        topLight.castShadow = false;
        scene.add(topLight);

        // 6. FRONT DETAIL LIGHT - Highlights fine details
        const detailLight = new THREE.SpotLight(0xffffff, 0.8, 5, Math.PI / 6, 0.3, 1.5);
        detailLight.position.set(0, 2, 3);
        detailLight.target.position.set(0, 0.4, 0);
        detailLight.castShadow = false;
        scene.add(detailLight);
        scene.add(detailLight.target);

        // ============================================
        // GROUND PLANE - SHADOW RECEIVER
        // ============================================
        const groundGeometry = new THREE.PlaneGeometry(50, 50);
        const groundMaterial = new THREE.MeshStandardMaterial({
            color: 0x2a2a3e,
            roughness: 0.9,
            metalness: 0.1,
            side: THREE.DoubleSide
        });

        const groundPlane = new THREE.Mesh(groundGeometry, groundMaterial);
        groundPlane.rotation.x = -Math.PI / 2;
        groundPlane.position.y = 0;
        groundPlane.receiveShadow = true;
        groundPlane.castShadow = false;
        scene.add(groundPlane);

        // Grid helper for spatial reference
        const gridHelper = new THREE.GridHelper(50, 50, 0x404060, 0x2a2a3e);
        gridHelper.position.y = 0.01;
        gridHelper.material.opacity = 0.5;
        gridHelper.material.transparent = true;
        scene.add(gridHelper);

        // Axes helper for orientation
        const axesHelper = new THREE.AxesHelper(80);
        // scene.add(axesHelper);

        let model = null;
        const motors = {
            motor2: null,
            motor3: null,
            motor4: null,
            motor5: null
        };

        // ============================================
        // GLB HIERARCHY ANALYSIS AND CORRECTION SYSTEM
        // ============================================


        function loadGLTFModel(filePath) {
            const loader = new GLTFLoader();
            loader.setMeshoptDecoder(MeshoptDecoder);

            // Suppress GLTFLoader warnings about unknown extensions
            const originalWarn = console.warn;
            console.warn = function (...args) {
                const message = args[0];
                if (typeof message === 'string') {
                    // Suppress unknown extension warnings
                    if (message.includes('Unknown extension')) {
                        return;
                    }
                    // Suppress meshopt SIMD warnings
                    if (message.includes('meshopt_decoder') && message.includes('SIMD')) {
                        return;
                    }
                }
                originalWarn.apply(console, args);
            };

            loader.load(
                filePath,
                function (gltf) {
                    // Restore original console.warn
                    console.warn = originalWarn;
                    model = gltf.scene;

                    // Position the arm at the center and rotate 180 degrees
                    model.position.set(0, 0, 0);
                    model.rotation.y = Math.PI; // 180 degrees in radians

                    scene.add(model);
                    model.updateMatrixWorld(true);

                    // console.log('=== GLB MODEL LOADED ===');
                    // console.log('Model positioned at center (0,0,0) and rotated 180 degrees');

                    // console.log('=== Hiding GLB Grounds and Environment ===');
                    model.traverse(function (child) {
                        const name = child.name ? child.name.toLowerCase() : '';
                        const exactName = child.name || '';

                        if (name.includes('flatgrid') ||
                            name.includes('geometry') ||
                            name.includes('environment') ||
                            name.includes('ground') ||
                            exactName === 'base_link' ||
                            exactName === 'Cube_01' ||
                            exactName === 'RSD455') {
                            child.visible = false;
                            // console.log(`Hidden: ${child.name}`);
                        }
                    });

                    // ============================================
                    // MATERIAL & SHADOW ENHANCEMENT FOR GLB MODEL
                    // ============================================
                    // console.log('=== Enhancing Materials and Shadows ===');
                    model.traverse(function (child) {
                        if (child.isMesh) {
                            // Enable shadow casting and receiving
                            child.castShadow = true;
                            child.receiveShadow = true;

                            // Ensure proper material properties for PBR
                            if (child.material) {
                                // Handle both single materials and material arrays
                                const materials = Array.isArray(child.material) ? child.material : [child.material];

                                materials.forEach(mat => {
                                    // Preserve original material properties from GLB
                                    if (mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial) {
                                        // Ensure proper rendering
                                        mat.needsUpdate = true;
                                        mat.side = THREE.FrontSide;

                                        // Enhance PBR properties if not set
                                        if (mat.roughness === undefined) mat.roughness = 0.6;
                                        if (mat.metalness === undefined) mat.metalness = 0.3;

                                        // Enable environment mapping if available
                                        mat.envMapIntensity = 1.0;
                                    } else if (mat.isMeshBasicMaterial) {
                                        // Convert basic materials to standard for proper lighting
                                        const standardMat = new THREE.MeshStandardMaterial({
                                            color: mat.color,
                                            map: mat.map,
                                            roughness: 0.7,
                                            metalness: 0.2
                                        });
                                        if (Array.isArray(child.material)) {
                                            const index = child.material.indexOf(mat);
                                            child.material[index] = standardMat;
                                        } else {
                                            child.material = standardMat;
                                        }
                                    }
                                });
                            }

                            // Optimize geometry for shadow rendering
                            if (child.geometry) {
                                child.geometry.computeVertexNormals();
                                if (!child.geometry.attributes.normal) {
                                    child.geometry.computeVertexNormals();
                                }
                            }
                        }
                    });
                    // console.log('✓ Material and shadow enhancement complete');

                    // console.log('\n=== Finding Arm Parts ===');

                    function findMeshByName(name) {
                        let found = null;
                        model.traverse((child) => {
                            if (!found && child.name === name) {
                                found = child;
                            }
                        });
                        return found;
                    }

                    const Mbajtesi_1 = findMeshByName('Mbajtesi_1');
                    const Biceps_up_1 = findMeshByName('Bicepsiup_1');
                    const Biceps_low_1 = findMeshByName('Bicepsilow_1');
                    const Forearm_1 = findMeshByName('Forearm_1');
                    const Forearmlow_1 = findMeshByName('Forearmlow_1');
                    const Knuckle_1 = findMeshByName('Knuckle_1');
                    const Palm_1 = findMeshByName('Palm_1');

                    // console.log('Found parts:');
                    // console.log('  Mbajtesi_1:', !!Mbajtesi_1);
                    // console.log('  Biceps_up_1:', !!Biceps_up_1);
                    // console.log('  Biceps_low_1:', !!Biceps_low_1);
                    // console.log('  Forearm_1:', !!Forearm_1);
                    // console.log('  Forearmlow_1:', !!Forearmlow_1);
                    // console.log('  Knuckle_1:', !!Knuckle_1);
                    // console.log('  Palm_1:', !!Palm_1);

                    fingerMeshes.index.tip = findMeshByName('i1_1');
                    fingerMeshes.index.mid = findMeshByName('i2_1');
                    fingerMeshes.index.base = findMeshByName('i3_1');
                    fingerMeshes.middle.tip = findMeshByName('m1_1');
                    fingerMeshes.middle.mid = findMeshByName('m2_1');
                    fingerMeshes.middle.base = findMeshByName('m3_1');
                    fingerMeshes.ring.tip = findMeshByName('r1_1');
                    fingerMeshes.ring.mid = findMeshByName('r2_1');
                    fingerMeshes.ring.base = findMeshByName('r3_1');
                    fingerMeshes.pinky.tip = findMeshByName('p1_1');
                    fingerMeshes.pinky.mid = findMeshByName('p2_1');
                    fingerMeshes.pinky.base = findMeshByName('p3_1');
                    fingerMeshes.thumb.tip = findMeshByName('t1_1');
                    fingerMeshes.thumb.mid = findMeshByName('t2_1');

                    const armObjects = [Mbajtesi_1, Biceps_up_1, Biceps_low_1, Forearm_1, Forearmlow_1, Knuckle_1, Palm_1,
                        fingerMeshes.index.tip, fingerMeshes.index.mid, fingerMeshes.index.base,
                        fingerMeshes.middle.tip, fingerMeshes.middle.mid, fingerMeshes.middle.base,
                        fingerMeshes.pinky.tip, fingerMeshes.pinky.mid, fingerMeshes.pinky.base,
                        fingerMeshes.ring.tip, fingerMeshes.ring.mid, fingerMeshes.ring.base,
                        fingerMeshes.thumb.tip, fingerMeshes.thumb.mid];

                    model.updateMatrixWorld(true);
                    const worldMatrices = new Map();

                    armObjects.forEach(obj => {
                        if (obj) {
                            obj.updateMatrixWorld();
                            worldMatrices.set(obj, obj.matrixWorld.clone());
                        }
                    });

                    const allFingerSegments = [
                        fingerMeshes.index.tip, fingerMeshes.index.mid, fingerMeshes.index.base,
                        fingerMeshes.middle.tip, fingerMeshes.middle.mid, fingerMeshes.middle.base,
                        fingerMeshes.pinky.tip, fingerMeshes.pinky.mid, fingerMeshes.pinky.base,
                        fingerMeshes.ring.tip, fingerMeshes.ring.mid, fingerMeshes.ring.base,
                        fingerMeshes.thumb.tip, fingerMeshes.thumb.mid
                    ];

                    if (Knuckle_1 && Palm_1) {
                        Knuckle_1.add(Palm_1);
                    }

                    if (Palm_1) {
                        // Only add tip segments (1_1) to Palm, mid and base will be children of tip
                        const tipSegments = [
                            fingerMeshes.index.tip,
                            fingerMeshes.middle.tip,
                            fingerMeshes.ring.tip,
                            fingerMeshes.pinky.tip,
                            fingerMeshes.thumb.tip
                        ].filter(f => f !== null);

                        tipSegments.forEach(finger => {
                            if (finger.parent) finger.parent.remove(finger);
                            Palm_1.add(finger);
                        });
                        // console.log('  Added tip segments to Palm_1');
                    }

                    // ESTABLISH FINGER SEGMENT HIERARCHY
                    // Make mid and base children of tip so they move together
                    // console.log('\n=== Building Finger Segment Hierarchy ===');

                    // Index finger: i1_1 (tip is root) -> i2_1 (mid) -> i3_1 (base)
                    if (fingerMeshes.index.tip && fingerMeshes.index.mid) {
                        if (fingerMeshes.index.mid.parent) fingerMeshes.index.mid.parent.remove(fingerMeshes.index.mid);
                        fingerMeshes.index.tip.add(fingerMeshes.index.mid);
                        // console.log('  Index: i1_1 -> i2_1');
                    }
                    if (fingerMeshes.index.mid && fingerMeshes.index.base) {
                        if (fingerMeshes.index.base.parent) fingerMeshes.index.base.parent.remove(fingerMeshes.index.base);
                        fingerMeshes.index.mid.add(fingerMeshes.index.base);
                        // console.log('  Index: i2_1 -> i3_1');
                    }

                    // Middle finger: m1_1 -> m2_1 -> m3_1
                    if (fingerMeshes.middle.tip && fingerMeshes.middle.mid) {
                        if (fingerMeshes.middle.mid.parent) fingerMeshes.middle.mid.parent.remove(fingerMeshes.middle.mid);
                        fingerMeshes.middle.tip.add(fingerMeshes.middle.mid);
                        // console.log('  Middle: m1_1 -> m2_1');
                    }
                    if (fingerMeshes.middle.mid && fingerMeshes.middle.base) {
                        if (fingerMeshes.middle.base.parent) fingerMeshes.middle.base.parent.remove(fingerMeshes.middle.base);
                        fingerMeshes.middle.mid.add(fingerMeshes.middle.base);
                        // console.log('  Middle: m2_1 -> m3_1');
                    }

                    // Ring finger: r1_1 -> r2_1 -> r3_1
                    if (fingerMeshes.ring.tip && fingerMeshes.ring.mid) {
                        if (fingerMeshes.ring.mid.parent) fingerMeshes.ring.mid.parent.remove(fingerMeshes.ring.mid);
                        fingerMeshes.ring.tip.add(fingerMeshes.ring.mid);
                        // console.log('  Ring: r1_1 -> r2_1');
                    }
                    if (fingerMeshes.ring.mid && fingerMeshes.ring.base) {
                        if (fingerMeshes.ring.base.parent) fingerMeshes.ring.base.parent.remove(fingerMeshes.ring.base);
                        fingerMeshes.ring.mid.add(fingerMeshes.ring.base);
                        // console.log('  Ring: r2_1 -> r3_1');
                    }

                    // Pinky finger: p1_1 -> p2_1 -> p3_1
                    if (fingerMeshes.pinky.tip && fingerMeshes.pinky.mid) {
                        if (fingerMeshes.pinky.mid.parent) fingerMeshes.pinky.mid.parent.remove(fingerMeshes.pinky.mid);
                        fingerMeshes.pinky.tip.add(fingerMeshes.pinky.mid);
                        // console.log('  Pinky: p1_1 -> p2_1');
                    }
                    if (fingerMeshes.pinky.mid && fingerMeshes.pinky.base) {
                        if (fingerMeshes.pinky.base.parent) fingerMeshes.pinky.base.parent.remove(fingerMeshes.pinky.base);
                        fingerMeshes.pinky.mid.add(fingerMeshes.pinky.base);
                        // console.log('  Pinky: p2_1 -> p3_1');
                    }

                    // Thumb: t1_1 -> t2_1 (no base for thumb)
                    if (fingerMeshes.thumb.tip && fingerMeshes.thumb.mid) {
                        if (fingerMeshes.thumb.mid.parent) fingerMeshes.thumb.mid.parent.remove(fingerMeshes.thumb.mid);
                        fingerMeshes.thumb.tip.add(fingerMeshes.thumb.mid);
                        // console.log('  Thumb: t1_1 -> t2_1');
                    }

                    model.updateMatrixWorld(true);

                    if (Forearmlow_1 && Knuckle_1) {
                        Forearmlow_1.add(Knuckle_1);
                    }

                    if (Forearm_1 && Forearmlow_1) {
                        Forearm_1.add(Forearmlow_1);
                    }

                    if (Biceps_low_1 && Forearm_1) {
                        Biceps_low_1.add(Forearm_1);
                    }

                    if (Biceps_up_1 && Biceps_low_1) {
                        Biceps_up_1.add(Biceps_low_1);
                    }

                    if (Mbajtesi_1 && Biceps_up_1) {
                        Mbajtesi_1.add(Biceps_up_1);
                    }

                    let armRoot = Mbajtesi_1 || Biceps_up_1;

                    if (Mbajtesi_1) {
                        if (Mbajtesi_1.parent && Mbajtesi_1.parent !== model && Mbajtesi_1.parent !== scene) {
                            Mbajtesi_1.parent.remove(Mbajtesi_1);
                        }
                        if (!Mbajtesi_1.parent) {
                            model.add(Mbajtesi_1);
                        }
                    }

                    function restoreWorldTransform(obj, worldMatrix) {
                        if (!obj || !worldMatrix) return;

                        if (obj.parent) {
                            obj.parent.updateMatrixWorld();
                            const parentWorldMatrix = obj.parent.matrixWorld.clone();
                            const parentInverse = new THREE.Matrix4().copy(parentWorldMatrix).invert();
                            const localMatrix = new THREE.Matrix4().multiplyMatrices(parentInverse, worldMatrix);

                            const position = new THREE.Vector3();
                            const quaternion = new THREE.Quaternion();
                            const scale = new THREE.Vector3();
                            localMatrix.decompose(position, quaternion, scale);

                            obj.position.copy(position);
                            obj.quaternion.copy(quaternion);
                            obj.scale.copy(scale);
                        } else {
                            const position = new THREE.Vector3();
                            const quaternion = new THREE.Quaternion();
                            const scale = new THREE.Vector3();
                            worldMatrix.decompose(position, quaternion, scale);
                            obj.position.copy(position);
                            obj.quaternion.copy(quaternion);
                            obj.scale.copy(scale);
                        }
                    }

                    if (Mbajtesi_1 && worldMatrices.has(Mbajtesi_1)) {
                        restoreWorldTransform(Mbajtesi_1, worldMatrices.get(Mbajtesi_1));
                        Mbajtesi_1.updateMatrixWorld(true);
                    }
                    if (Biceps_up_1 && worldMatrices.has(Biceps_up_1)) {
                        restoreWorldTransform(Biceps_up_1, worldMatrices.get(Biceps_up_1));
                        Biceps_up_1.updateMatrixWorld(true);
                    }
                    if (Biceps_low_1 && worldMatrices.has(Biceps_low_1)) {
                        restoreWorldTransform(Biceps_low_1, worldMatrices.get(Biceps_low_1));
                        Biceps_low_1.updateMatrixWorld(true);
                    }
                    if (Forearm_1 && worldMatrices.has(Forearm_1)) {
                        restoreWorldTransform(Forearm_1, worldMatrices.get(Forearm_1));
                        Forearm_1.updateMatrixWorld(true);
                    }
                    if (Forearmlow_1 && worldMatrices.has(Forearmlow_1)) {
                        restoreWorldTransform(Forearmlow_1, worldMatrices.get(Forearmlow_1));
                        Forearmlow_1.updateMatrixWorld(true);
                    }
                    if (Knuckle_1 && worldMatrices.has(Knuckle_1)) {
                        restoreWorldTransform(Knuckle_1, worldMatrices.get(Knuckle_1));
                        Knuckle_1.updateMatrixWorld(true);
                    }
                    if (Palm_1 && worldMatrices.has(Palm_1)) {
                        restoreWorldTransform(Palm_1, worldMatrices.get(Palm_1));
                        Palm_1.updateMatrixWorld(true);
                    }

                    allFingerSegments.forEach(finger => {
                        if (finger && worldMatrices.has(finger)) {
                            restoreWorldTransform(finger, worldMatrices.get(finger));
                            finger.updateMatrixWorld(true);
                        }
                    });

                    model.updateMatrixWorld(true);

                    // Store initial rotations for all finger segments AFTER hierarchy is built
                    // console.log('\n=== Storing Initial Finger Rotations (after hierarchy) ===');
                    Object.keys(fingerMeshes).forEach(fingerKey => {
                        ['tip', 'mid', 'base'].forEach(segment => {
                            const mesh = fingerMeshes[fingerKey][segment];
                            if (mesh) {
                                fingerInitialRotations.set(mesh, {
                                    x: mesh.rotation.x,
                                    y: mesh.rotation.y,
                                    z: mesh.rotation.z
                                });
                                // console.log(`  Stored initial rotation for ${fingerKey}.${segment}: x=${mesh.rotation.x.toFixed(3)}`);
                            }
                        });
                    });

                    motors.motor2 = Forearm_1;
                    motors.motor3 = Mbajtesi_1;
                    motors.motor4 = Biceps_up_1;
                    motors.motor5 = Biceps_low_1;
                    motors.motor6 = Forearmlow_1;
                    motors.motor7 = Knuckle_1;
                    motors.motor8 = Palm_1;

                    // console.log('\n✓ Hierarchy built (script2.js method)\n');

                    setTimeout(() => {
                        if (!armSystemInitialized && model) {
                            armSystemInitialized = initializeArmJointSystem();
                            // console.log('✓ Arm system initialized');
                        }
                    }, 100);
                },
                function (xhr) {
                    if (xhr.lengthComputable) {
                    }
                },
                function (error) {
                    // Restore original console.warn on error too
                    console.warn = originalWarn;

                    console.error('Error loading GLTF model:', error);
                    console.error('Make sure the file exists and you are running from a web server (not file://)');
                    console.error('Try: python -m http.server 8000 (then open http://localhost:8000)');
                }
            );
        }

        const sliders = document.querySelectorAll('.slider-wrapper');
        activeSliders.length = 0;  // Clear existing array

        for (let i = 0; i < sliders.length; i++) {
            const label = sliders[i].querySelector('.slider-label');
            const slider = sliders[i].querySelector('.slider');

            if (label && label.textContent.trim() !== 'N/A' && slider && !slider.disabled) {
                activeSliders.push(slider);
            }
        }

        // console.log(`Found ${activeSliders.length} active sliders for movement control`);

        for (let i = 0; i < sliders.length; i++) {
            const label = sliders[i].querySelector('.slider-label');
            const slider = sliders[i].querySelector('.slider');

            if (label && label.textContent.trim() !== 'N/A' && slider && !slider.disabled) {
                activeSliders.push(slider);
            }
        }

        // ============================================
        // BIOMECHANICAL ARM MOVEMENT SYSTEM - HIERARCHICAL JOINT CONTROL
        // ============================================
        // This system implements natural humanoid arm movement where rotating any joint
        // automatically moves all connected child joints through proper ThreeJS parent-child hierarchy.
        //
        // HIERARCHY CHAIN (parent -> child):
        // Mbajtesi_1 -> Bicepsiup_1 -> Bicepsilow_1 -> Forearm_1 -> Palm_1 -> [All Finger Segments]
        //
        // When a parent rotates, all children automatically inherit that rotation through ThreeJS's
        // built-in matrix transformation system. This mimics real human biomechanics perfectly.

        // Store references to arm joint meshes
        const armJoints = {
            shoulderBlade: null,  // Mbajtesi_1 (root of arm hierarchy)
            shoulder: null,       // Bicepsiup_1 (shoulder joint)
            biceps: null,         // Bicepsilow_1 (upper arm twist)
            elbow: null,          // Forearm_1 (elbow joint)
            forearmlow: null,     // Forearmlow_1 (wrist rotation)
            knuckle: null,        // Knuckle_1 (wrist bend)
            palm: null            // Palm_1 (palm rotation)
        };

        // Store initial rotations for each joint to enable relative rotation
        const initialRotations = new Map();

        /**
         * STEP 1: Find arm mesh objects by name in the loaded model
         * Supports flexible name matching to handle variations in GLB exports
         */
        function findArmMeshByName(name) {
            if (!model) {
                console.warn(`findArmMeshByName: model not loaded`);
                return null;
            }

            let found = null;
            const candidates = [];

            model.traverse((child) => {
                if (found) return;

                const childName = child.name || '';
                const nameLower = childName.toLowerCase();
                const searchLower = name.toLowerCase();

                // Collect all meshes for debugging
                if (child.isMesh && childName) {
                    candidates.push(childName);
                }

                // Try exact match first
                if (childName === name || nameLower === searchLower) {
                    found = child;
                    return;
                }

                // Try partial match (contains)
                if (nameLower.includes(searchLower) || searchLower.includes(nameLower)) {
                    if (!found) { // Only take first match
                        found = child;
                    }
                }
            });

            if (!found) {
                console.warn(`Could not find ${name}. Available meshes:`, candidates.slice(0, 20));
            }

            return found;
        }

        /**
         * STEP 2 & 3: Initialize the arm joint system
         * - Finds all arm meshes in the model
         * - Stores references to each joint
         * - Records initial rotations for relative movement
         * - Searches the model directly to find meshes
         */
        function initializeArmJointSystem() {
            if (!model) {
                console.warn('⚠ Model not loaded - cannot initialize arm joint system');
                return false;
            }

            // First try to use the motor assignments if available
            if (motors.motor4) armJoints.shoulderBlade = motors.motor4;  // motor4 = Bicepsiup_1
            if (motors.motor3) armJoints.shoulder = motors.motor3;       // motor3 = Mbajtesi_1
            if (motors.motor5) armJoints.biceps = motors.motor5;
            if (motors.motor2) armJoints.elbow = motors.motor2;
            if (motors.motor6) armJoints.forearmlow = motors.motor6;
            if (motors.motor7) armJoints.knuckle = motors.motor7;
            if (motors.motor8) armJoints.palm = motors.motor8;

            // If any are missing, search the model directly
            const meshNames = {
                shoulderBlade: 'Bicepsiup_1',
                shoulder: 'Mbajtesi_1',
                biceps: 'Bicepsilow_1',
                elbow: 'Forearm_1',
                forearmlow: 'Forearmlow_1',
                knuckle: 'Knuckle_1',
                palm: 'Palm_1'
            };

            Object.keys(meshNames).forEach(jointKey => {
                if (!armJoints[jointKey]) {
                    // Try to find it in the model
                    armJoints[jointKey] = findArmMeshByName(meshNames[jointKey]);
                }
            });

            // Verify all joints were found
            const jointNames = ['shoulderBlade', 'shoulder', 'biceps', 'elbow', 'forearmlow', 'knuckle', 'palm'];
            const displayNames = ['Bicepsiup_1', 'Mbajtesi_1', 'Bicepsilow_1', 'Forearm_1', 'Forearmlow_1', 'Knuckle_1', 'Palm_1'];
            let allFound = true;

            jointNames.forEach((jointKey, index) => {
                const joint = armJoints[jointKey];
                if (joint) {
                    // Store initial rotation (local space)
                    initialRotations.set(jointKey, {
                        x: joint.rotation.x,
                        y: joint.rotation.y,
                        z: joint.rotation.z
                    });
                } else {
                    console.warn(`✗ ${jointKey} joint (${displayNames[index]}): MISSING`);
                    allFound = false;
                }
            });

            // Verify hierarchy is correct by checking parent-child relationships

            // Check if Mbajtesi_1 exists and verify it's the parent of Shoulder_1
            let mbajtesiFound = false;
            if (model) {
                model.traverse((child) => {
                    if (child.name === 'Mbajtesi_1' || child.name === 'Mbajtesi') {
                        mbajtesiFound = true;
                    }
                });
            }
            if (!mbajtesiFound) {
                // console.log('ℹ Mbajtesi_1 not found in model - using Shoulder_1 as root');
            }

            // Check Mbajtesi_1 -> Bicepsiup_1
            if (armJoints.shoulder && armJoints.shoulderBlade) {
                if (armJoints.shoulderBlade.parent === armJoints.shoulder) {
                } else {
                    console.warn('✗ Mbajtesi_1 -> Bicepsiup_1 (incorrect, fixing...)');
                    // Try to fix the hierarchy
                    if (armJoints.shoulderBlade.parent) {
                        armJoints.shoulderBlade.parent.remove(armJoints.shoulderBlade);
                    }
                    armJoints.shoulder.add(armJoints.shoulderBlade);
                }
            } else {
                if (!armJoints.shoulder) {
                    console.warn('⚠ Mbajtesi_1 not found - Bicepsiup_1 will be root of hierarchy');
                }
            }

            // Check Bicepsiup_1 -> Bicepsilow_1
            if (armJoints.shoulderBlade && armJoints.biceps) {
                if (armJoints.biceps.parent === armJoints.shoulderBlade) {
                    // console.log('✓ Bicepsiup_1 -> Bicepsilow_1 (correct)');
                } else {
                    console.warn('✗ Bicepsiup_1 -> Bicepsilow_1 (incorrect, fixing...)');
                    if (armJoints.biceps.parent) {
                        armJoints.biceps.parent.remove(armJoints.biceps);
                    }
                    armJoints.shoulderBlade.add(armJoints.biceps);
                    // console.log('✓ Fixed: Bicepsiup_1 -> Bicepsilow_1');
                }
            } else {
                if (!armJoints.shoulderBlade) {
                    console.warn('⚠ Bicepsiup_1 not found - hierarchy incomplete');
                }
                if (!armJoints.biceps) {
                    console.warn('⚠ Bicepsilow_1 not found - hierarchy incomplete');
                }
            }

            // Check Bicepsilow_1 -> Forearm_1
            if (armJoints.biceps && armJoints.elbow) {
                if (armJoints.elbow.parent === armJoints.biceps) {
                    // console.log('✓ Bicepsilow_1 -> Forearm_1 (correct)');
                } else {
                    console.warn('✗ Bicepsilow_1 -> Forearm_1 (incorrect, fixing...)');
                    if (armJoints.elbow.parent) {
                        armJoints.elbow.parent.remove(armJoints.elbow);
                    }
                    armJoints.biceps.add(armJoints.elbow);
                    // console.log('✓ Fixed: Bicepsilow_1 -> Forearm_1');
                }
            } else {
                if (!armJoints.biceps) {
                    console.warn('⚠ Bicepsilow_1 not found - cannot attach Forearm_1');
                }
                if (!armJoints.elbow) {
                    console.warn('⚠ Forearm_1 not found - hierarchy incomplete');
                }
            }

            // Update world matrices after any hierarchy fixes
            model.updateMatrixWorld(true);
            // ============================================
            // REGISTER FINGER SEGMENTS FOR CURLING SYSTEM
            // ============================================
            // Create finger segments object for registration

            // Register the finger segments
            registerFingerSegments(fingerMeshes);

            return allFound;
        }

        /**
         * STEP 4-7: Movement functions for each joint
         * Each function rotates ONLY the specified joint mesh.
         * All child joints automatically move through ThreeJS parent-child hierarchy.
         */

        /**
         * STEP 4: Shoulder Blade Movement (Mbajtesi_1 X-axis rotation)
         * Rotates Mbajtesi_1 on X-axis for wheel-like spin along arm's length
         * Moves: Mbajtesi_1, Bicepsiup_1, Bicepsilow_1, Forearm_1, Palm_1, and all finger joints
         * @param {number} angle - Rotation angle in radians
         */
        function rotateShoulderBlade(angle) {
            // Rotate Shoulder_1 on X-axis (wheel-like spin along arm's length)
            const shoulderJoint = armJoints.shoulder;
            if (!shoulderJoint) {
                console.warn('⚠ Shoulder joint not available for shoulder blade slider');
                return;
            }

            const shoulderInitial = initialRotations.get('shoulder');
            if (!shoulderInitial) {
                console.warn('⚠ Initial rotation for shoulder not stored');
                return;
            }

            // Apply rotation to Shoulder_1's X-axis (spins like a wheel) - REVERSED
            shoulderJoint.rotation.x = shoulderInitial.x - angle;

            // Update Shoulder_1 matrices to propagate to all children
            shoulderJoint.updateMatrixWorld(true);
        }

        /**
         * STEP 5: Shoulder Movement (Bicepsiup_1 with Mbajtesi_1 static)
         * Mbajtesi_1 stays static, only moves Bicepsiup_1, Bicepsilow_1, Forearm_1, Palm_1, and all finger joints
         * @param {number} angle - Rotation angle in radians
         */
        function rotateShoulder(angle) {
            // Rotate Bicepsiup_1 on Y-axis while Mbajtesi_1 stays static
            const joint = armJoints.shoulderBlade; // This is Bicepsiup_1
            if (!joint) {
                console.warn('⚠ Biceps_up_1 joint not available for shoulder slider');
                return;
            }

            const initial = initialRotations.get('shoulderBlade');
            if (!initial) return;

            // Rotate Biceps_up_1 around Y axis (arm moves while Shoulder_1 stays static) - REVERSED
            joint.rotation.y = initial.y - angle;

            // console.log(`  Shoulder slider: Biceps_up_1 rotation.y = ${joint.rotation.y.toFixed(3)} (angle: ${angle.toFixed(3)})`);

            // Update matrices to propagate transformation to all children
            joint.updateMatrixWorld(true);
        }

        /**
         * STEP 6: Biceps Movement (Biceps_low_1)
         * Moves: Biceps_low_1, Forearm_1, Palm_1, and all finger joints
         * @param {number} angle - Rotation angle in radians
         */
        function rotateBiceps(angle) {
            const joint = armJoints.biceps;
            if (!joint) {
                console.warn('⚠ Biceps joint not available');
                return;
            }

            const initial = initialRotations.get('biceps');
            if (!initial) return;

            // Rotate around Z axis (longitudinal rotation of forearm) - REVERSED
            joint.rotation.z = initial.z - angle;

            // Update matrices to propagate transformation to all children
            joint.updateMatrixWorld(true);
        }

        /**
         * STEP 7: Elbow Movement (Forearm_1)
         * Moves: Forearm_1, Palm_1, and all finger joints
         * @param {number} angle - Rotation angle in radians
         */
        function rotateElbow(angle) {
            const joint = armJoints.elbow;
            if (!joint) {
                console.warn('⚠ Elbow joint not available');
                return;
            }

            const initial = initialRotations.get('elbow');
            if (!initial) return;

            // Rotate around X axis (bend elbow) - REVERSED
            joint.rotation.x = initial.x - angle;

            // Update matrices to propagate transformation to all children
            joint.updateMatrixWorld(true);
        }

        /**
         * STEP 8: Forearmlow Movement (Forearmlow_1)
         * Rotates like biceps - Z axis rotation
         * Range: 0 to 90 degrees (90 is default/straight, 0 is max rotation)
         * @param {number} angle - Rotation angle in radians
         */
        function rotateForearmlow(angle) {
            const joint = armJoints.forearmlow;
            if (!joint) {
                console.warn('⚠ Forearmlow joint not available');
                return;
            }

            const initial = initialRotations.get('forearmlow');
            if (!initial) return;

            // Rotate around Z axis like biceps - REVERSED
            joint.rotation.z = initial.z - angle;

            // Update matrices to propagate transformation to all children
            joint.updateMatrixWorld(true);
        }

        /**
         * STEP 9: Knuckle Movement (Knuckle_1)
         * Rotates like palm - Y axis rotation
         * Range: -45 to 45 degrees (0 is default)
         * @param {number} angle - Rotation angle in radians
         */
        function rotateKnuckle(angle) {
            const joint = armJoints.knuckle;
            if (!joint) {
                console.warn('⚠ Knuckle joint not available');
                return;
            }

            const initial = initialRotations.get('knuckle');
            if (!initial) return;

            // Rotate around Y axis like palm - REVERSED
            joint.rotation.y = initial.y - angle;

            // Update matrices to propagate transformation to all children
            joint.updateMatrixWorld(true);
        }

        /**
         * STEP 10: Palm Movement (Palm_1)
         * Rotates like knuckle - X axis rotation
         * Range: 0 to -60 degrees (0 is default/straight)
         * @param {number} angle - Rotation angle in radians
         */
        function rotatePalm(angle) {
            const joint = armJoints.palm;
            if (!joint) {
                console.warn('⚠ Palm joint not available');
                return;
            }

            const initial = initialRotations.get('palm');
            if (!initial) return;

            // Rotate around X axis like knuckle - REVERSED
            joint.rotation.x = initial.x - angle;

            // Update matrices to propagate transformation to all children
            joint.updateMatrixWorld(true);
        }

        // Track initialization state
        let armSystemInitialized = false;

        /**
         * Ensure arm joint system is initialized before use
         * Called automatically when sliders are moved
         */
        function ensureArmSystemInitialized() {
            if (armSystemInitialized) {
                return true;
            }
            if (!model) {
                console.warn('⚠ Model not loaded - cannot initialize arm joint system');
                return false;
            }
            armSystemInitialized = initializeArmJointSystem();
            return armSystemInitialized;
        }

        // ============================================
        // SLIDER EVENT HANDLERS - HIERARCHICAL ARM MOVEMENT WITH RATE LIMITING
        // ============================================
        // Each slider controls one joint. Moving a joint automatically moves all
        // hierarchical children through ThreeJS parent-child relationships.
        //
        // STEP 8: Ensure independent joint control with automatic child propagation

        // Rate limiting system to prevent fast motor movements
        const sliderAnimations = activeSliders.map(slider => ({
            currentValue: parseFloat(slider.value),
            targetValue: parseFloat(slider.value),
            animationId: null,
            isAnimating: false
        }));

        const MOVEMENT_SPEED = 50; // degrees per second (matches reset animation speed)

        function animateSliderToTarget(sliderIndex, slider, displayElement, rotateFunction, label) {
            const animation = sliderAnimations[sliderIndex];

            if (animation.currentValue === animation.targetValue) {
                animation.isAnimating = false;
                return;
            }

            const lastTime = animation.lastTime || Date.now();
            const currentTime = Date.now();
            const deltaTime = (currentTime - lastTime) / 1000; // Convert to seconds
            animation.lastTime = currentTime;

            const maxStep = MOVEMENT_SPEED * deltaTime;
            const difference = animation.targetValue - animation.currentValue;
            const step = Math.sign(difference) * Math.min(Math.abs(difference), maxStep);

            animation.currentValue += step;

            // Update slider visual position
            // For SHOULDER slider (index 1), invert the value for display (0° shows as 0, -90° shows slider at 90)
            // For PALM slider (index 6), invert the value for display (0° shows as 0, -60° shows slider at 60)
            if (sliderIndex === 1) {
                slider.value = -animation.currentValue;  // Invert for visual slider position
            } else if (sliderIndex === 6) {
                slider.value = -animation.currentValue;  // Invert for visual slider position
            } else {
                slider.value = animation.currentValue;
            }

            // Update display card
            if (displayElement) {
                displayElement.textContent = `${animation.currentValue.toFixed(1)}°`;
            }
            const radianDisplay = slider.parentElement.querySelector('.radian-display');
            if (radianDisplay) {
                const radianValue = animation.currentValue * (Math.PI / 180);
                radianDisplay.textContent = `${radianValue.toFixed(2)} rad`;
            }

            // Apply rotation
            const angleRad = animation.currentValue * (Math.PI / 180);
            rotateFunction(angleRad);

            // Publish gradual MQTT values during animation
            publishSliderValue(label.replace(' ', ''), animation.currentValue);

            // Continue animation if not at target
            if (Math.abs(animation.targetValue - animation.currentValue) > 0.01) {
                animation.animationId = requestAnimationFrame(() =>
                    animateSliderToTarget(sliderIndex, slider, displayElement, rotateFunction, label)
                );
            } else {
                animation.currentValue = animation.targetValue;
                animation.isAnimating = false;
            }
        }

        function startSliderAnimation(sliderIndex, slider, displayElement, rotateFunction, label) {
            const animation = sliderAnimations[sliderIndex];
            animation.targetValue = parseFloat(slider.value);

            if (!animation.isAnimating) {
                animation.isAnimating = true;
                animation.lastTime = Date.now();
                animateSliderToTarget(sliderIndex, slider, displayElement, rotateFunction, label);
            }
        }

        // Slider 0: SHOULDER BLADE - Controls Biceps_up_1 rotation
        // Moves: Biceps_up_1, Biceps_low_1, Forearm_1, Palm_1, and all finger joints (X-axis forward/back)
        activeSliders[0].addEventListener('input', function () {
            const displayElement = this.parentElement.querySelector('.slider-value-display');
            // Convert to radians and update radian display
            const radianValue = parseFloat(this.value) * (Math.PI / 180);
            const radianDisplay = this.parentElement.querySelector('.radian-display');
            if (radianDisplay) {
                radianDisplay.textContent = `${radianValue.toFixed(2)} rad`;
            }
            startSliderAnimation(0, this, displayElement, rotateShoulderBlade, 'Shoulder Blade');
            // Publish to MQTT
            publishSliderValue('ShoulderBlade', parseFloat(this.value));
        });

        // Slider 1: SHOULDER - Controls Shoulder_1 rotation
        // Moves: Shoulder_1 and entire arm (Y-axis rotation)
        // Inverted: slider 0 (left) = 0°, slider 90 (right) = -90°
        if (activeSliders[1]) {
            activeSliders[1].addEventListener('input', function () {
                const displayElement = this.parentElement.querySelector('.slider-value-display');
                const invertedSlider = {
                    value: -parseFloat(this.value)  // Invert the value
                };
                if (displayElement) {
                    displayElement.textContent = invertedSlider.value.toFixed(1) + '°';
                }
                // Convert to radians and update radian display
                const radianValue = invertedSlider.value * (Math.PI / 180);
                const radianDisplay = this.parentElement.querySelector('.radian-display');
                if (radianDisplay) {
                    radianDisplay.textContent = `${radianValue.toFixed(2)} rad`;
                }
                sliderAnimations[1].targetValue = invertedSlider.value;
                if (!sliderAnimations[1].isAnimating) {
                    sliderAnimations[1].isAnimating = true;
                    sliderAnimations[1].lastTime = Date.now();
                    animateSliderToTarget(1, this, displayElement, rotateShoulder, 'Shoulder');
                }
                // Publish to MQTT
                publishSliderValue('Shoulder', invertedSlider.value);
            });
        }

        // Slider 2: BICEPS - Controls Biceps_low_1 rotation
        // Moves: Biceps_low_1, Forearm_1, Palm_1, and all finger joints
        if (activeSliders[2]) {
            activeSliders[2].addEventListener('input', function () {
                const displayElement = this.parentElement.querySelector('.slider-value-display');
                // Convert to radians and update radian display
                const radianValue = parseFloat(this.value) * (Math.PI / 180);
                const radianDisplay = this.parentElement.querySelector('.radian-display');
                if (radianDisplay) {
                    radianDisplay.textContent = `${radianValue.toFixed(2)} rad`;
                }
                startSliderAnimation(2, this, displayElement, rotateBiceps, 'Biceps');
                // Publish to MQTT
                publishSliderValue('Biceps', parseFloat(this.value));
            });
        }

        // Slider 3: ELBOW - Controls Forearm_1 rotation
        // Moves: Forearm_1, Palm_1, and all finger joints
        if (activeSliders[3]) {
            activeSliders[3].addEventListener('input', function () {
                const displayElement = this.parentElement.querySelector('.slider-value-display');
                // Convert to radians and update radian display
                const radianValue = parseFloat(this.value) * (Math.PI / 180);
                const radianDisplay = this.parentElement.querySelector('.radian-display');
                if (radianDisplay) {
                    radianDisplay.textContent = `${radianValue.toFixed(2)} rad`;
                }
                startSliderAnimation(3, this, displayElement, rotateElbow, 'Elbow');
                // Publish to MQTT
                publishSliderValue('Elbow', parseFloat(this.value));
            });
        }

        // Slider 4: FOREARMLOW - Controls Forearmlow_1 rotation
        // Rotates like biceps (Z-axis), range 0-90 degrees
        if (activeSliders[4]) {
            activeSliders[4].addEventListener('input', function () {
                const displayElement = this.parentElement.querySelector('.slider-value-display');
                // Convert to radians and update radian display
                const radianValue = parseFloat(this.value) * (Math.PI / 180);
                const radianDisplay = this.parentElement.querySelector('.radian-display');
                if (radianDisplay) {
                    radianDisplay.textContent = `${radianValue.toFixed(2)} rad`;
                }
                startSliderAnimation(4, this, displayElement, rotateForearmlow, 'Forearmlow');
                // Publish to MQTT
                publishSliderValue('Forearmlow', parseFloat(this.value));
            });
        }

        // Slider 5: KNUCKLE - Controls Knuckle_1 rotation
        // Rotates like shoulder blade (X-axis), range -45 to 45 degrees
        if (activeSliders[5]) {
            activeSliders[5].addEventListener('input', function () {
                const displayElement = this.parentElement.querySelector('.slider-value-display');
                // Convert to radians and update radian display
                const radianValue = parseFloat(this.value) * (Math.PI / 180);
                const radianDisplay = this.parentElement.querySelector('.radian-display');
                if (radianDisplay) {
                    radianDisplay.textContent = `${radianValue.toFixed(2)} rad`;
                }
                startSliderAnimation(5, this, displayElement, rotateKnuckle, 'Knuckle');
                // Publish to MQTT
                publishSliderValue('Knuckle', parseFloat(this.value));
            });
        }

        // Slider 6: PALM - Controls Palm_1 rotation
        // Rotates like knuckle (X-axis), range 0 to -60 degrees
        // Inverted: slider 0 (left) = 0°, slider 60 (right) = -60°
        if (activeSliders[6]) {
            activeSliders[6].addEventListener('input', function () {
                const displayElement = this.parentElement.querySelector('.slider-value-display');
                const invertedSlider = {
                    value: -parseFloat(this.value)  // Invert the value
                };
                if (displayElement) {
                    displayElement.textContent = invertedSlider.value.toFixed(1) + '°';
                }
                // Convert to radians and update radian display
                const radianValue = invertedSlider.value * (Math.PI / 180);
                const radianDisplay = this.parentElement.querySelector('.radian-display');
                if (radianDisplay) {
                    radianDisplay.textContent = `${radianValue.toFixed(2)} rad`;
                }
                sliderAnimations[6].targetValue = invertedSlider.value;
                if (!sliderAnimations[6].isAnimating) {
                    sliderAnimations[6].isAnimating = true;
                    sliderAnimations[6].lastTime = Date.now();
                    animateSliderToTarget(6, this, displayElement, rotatePalm, 'Palm');
                }
                // Publish to MQTT
                publishSliderValue('Palm', invertedSlider.value);
            });
        }

        // Reset button functionality
        const resetBtn = document.getElementById('resetSlidersBtn');
        if (resetBtn) {
            resetBtn.addEventListener('click', function () {
                activeSliders.forEach((slider, index) => {
                    sliderAnimations[index].targetValue = 0;
                    // Update radian display for reset
                    const radianValue = 0 * (Math.PI / 180);
                    const radianDisplay = slider.parentElement.querySelector('.radian-display');
                    if (radianDisplay) {
                        radianDisplay.textContent = `${radianValue.toFixed(2)} rad`;
                    }
                    if (!sliderAnimations[index].isAnimating) {
                        const displayElement = slider.parentElement.querySelector('.slider-value-display');
                        sliderAnimations[index].isAnimating = true;
                        sliderAnimations[index].lastTime = Date.now();

                        const rotateFunction = [rotateShoulderBlade, rotateShoulder, rotateBiceps, rotateElbow, rotateForearmlow, rotateKnuckle, rotatePalm][index];
                        const label = ['Shoulder Blade', 'Shoulder', 'Biceps', 'Elbow', 'Forearmlow', 'Knuckle', 'Palm'][index];

                        animateSliderToTarget(index, slider, displayElement, rotateFunction, label);
                    }
                });
            });
        }

        // ============================================
        // SLIDER CONTROL UTILITY FUNCTIONS
        // ============================================

        function animate() {
            requestAnimationFrame(animate);

            // Update OrbitControls for smooth damping
            controls.update();

            // Update matrices every frame to ensure rotations propagate
            if (model) {
                model.updateMatrixWorld(true);
            }
            renderer.render(scene, camera);
        }

        function handleResize() {
            const width = container.clientWidth;
            const height = container.clientHeight;
            camera.aspect = width / height;
            camera.updateProjectionMatrix();
            renderer.setSize(width, height);
        }

        window.addEventListener('resize', handleResize);

        const modelPath = 'arm.glb';
        const fileExtension = modelPath.split('.').pop().toLowerCase();

        if (fileExtension === 'gltf' || fileExtension === 'glb') {
            loadGLTFModel(modelPath);
        } else if (fileExtension === 'stl') {
            loadSTLModel(modelPath);
        }

        animate();
    }

    initThreeJS();
    // Initialize radian displays on page load
    document.addEventListener('DOMContentLoaded', function () {
        setTimeout(() => {
            const sliders = document.querySelectorAll('.slider');
            sliders.forEach((slider) => {
                if (!slider.disabled) {
                    const degreeValue = parseFloat(slider.value);
                    const radianValue = degreeValue * (Math.PI / 180);
                    const radianDisplay = slider.parentElement.querySelector('.radian-display');
                    if (radianDisplay) {
                        radianDisplay.textContent = `${radianValue.toFixed(2)} rad`;
                    }
                }
            });
        }, 1000);
    });
})();
