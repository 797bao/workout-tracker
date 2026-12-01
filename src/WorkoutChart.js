// WorkoutChart.js — strength + cardio bubble chart, with mobile portrait redesign
// (hamburger drawer, locked y-axis, horizontally scrollable wide chart, compact legend).
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Chart, registerables } from 'chart.js';
import 'chartjs-adapter-date-fns';
import { initializeApp } from 'firebase/app';
// `set` is aliased: date-fns already exports a `set` into this module below.
import { getDatabase, ref, onValue, query, orderByKey, startAt, endAt, set as dbSet } from 'firebase/database';
import { getAuth, signInWithCustomToken, signInWithCredential, signInWithPopup, GoogleAuthProvider, onAuthStateChanged } from 'firebase/auth';
import './WorkoutChart.css';
import { set } from 'date-fns';
import Stats from './Stats';
import BodyStatsView from './BodyStatsView';
import RunningView from './RunningView';
import MeasurementsView from './MeasurementsView';

// Register Chart.js components
Chart.register(...registerables);


// Firebase configuration — values come from REACT_APP_* env vars.
// Local dev: set them in .env.local (gitignored).
// Production (GitHub Pages): inject via GitHub Actions secrets at build time.
const firebaseConfig = {
    apiKey: process.env.REACT_APP_FIREBASE_API_KEY,
    authDomain: process.env.REACT_APP_FIREBASE_AUTH_DOMAIN,
    databaseURL: process.env.REACT_APP_FIREBASE_DATABASE_URL,
    projectId: process.env.REACT_APP_FIREBASE_PROJECT_ID,
    storageBucket: process.env.REACT_APP_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.REACT_APP_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.REACT_APP_FIREBASE_APP_ID,
    measurementId: process.env.REACT_APP_FIREBASE_MEASUREMENT_ID
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const database = getDatabase(app);
const auth = getAuth(app);
// Cardio activities whose tooltip shows the watch's VO2 max (samsungHealth/vo2max).
// The watch only measures it on outdoor runs, so a day without a reading shows
// the latest one before it, if it is at most VO2_MAX_AGE_DAYS old.
const VO2_ACTIVITIES = new Set(['jogging', 'missionpeak']);
const VO2_MAX_AGE_DAYS = 60;

// Pages listed above the year list in the sidebar; 'chart' is the month view.
const SIDE_PAGES = [
    { id: 'stats', icon: '★', label: 'Stats' },
    { id: 'body', icon: '◐', label: 'Body Stats' },
    { id: 'running', icon: '♥', label: 'Running' },
    { id: 'measurements', icon: '◇', label: 'Measures' },
];

let today = new Date();
let currentDay = today.getDate().toString();
let isCurrentMonth;

const DateSidebar = ({ dateRange, setDateRange, isOpen, onClose, page, setPage }) => {


    // Get current date to highlight active month
    const currentYear = dateRange.startDate.getFullYear().toString();
    const currentMonth = dateRange.startDate.getMonth();

    const [expandedYears, setExpandedYears] = useState({
        '2024': currentYear === '2024',
        '2025': currentYear === '2025',
        '2026': currentYear === '2026',
        '2027': currentYear === '2027',
        '2028': currentYear === '2028',
        '2029': currentYear === '2029',
        '2030': currentYear === '2030'
    });

    // Helper to convert month index to name
    const getMonthName = (monthIndex) => {
        return new Date(2000, monthIndex, 1).toLocaleString('default', { month: 'long' });
    };

    // Toggle year expansion
    const toggleYear = (year) => {
        setExpandedYears(prev => ({
            ...prev,
            [year]: !prev[year]
        }));
    };

    // Handle month selection
    const handleMonthSelect = (year, monthIndex) => {
        const startDate = new Date(parseInt(year), monthIndex, 1);
        const endDate = new Date(parseInt(year), monthIndex + 1, 0);

        setDateRange({
            startDate,
            endDate
        });
        if (setPage) setPage('chart'); // picking a month always returns to the chart
    };

    // Generate years from 2024 to 2030
    const years = ['2024', '2025', '2026', '2027', '2028', '2029', '2030'];

    // Wrap the original month-select handler to also close the drawer on mobile
    const handleMonthSelectAndClose = (year, monthIndex) => {
        handleMonthSelect(year, monthIndex);
        if (onClose) onClose();
    };

    return (
        <div className={`date-sidebar ${isOpen ? 'drawer-open' : ''}`}>
            {/* Stats, Body Stats, Running and Measures pages — sit above the year list */}
            <div className="stats-nav-group">
                {SIDE_PAGES.map(p => (
                    <div
                        key={p.id}
                        className={`stats-nav-item ${page === p.id ? 'active' : ''}`}
                        onClick={() => { setPage(p.id); if (onClose) onClose(); }}
                    >
                        <span className="stats-nav-icon">{p.icon}</span>
                        <span>{p.label}</span>
                    </div>
                ))}
            </div>
            {years.map(year => (
                <div key={year} className="year-section">
                    <div
                        className="year-header"
                        onClick={() => toggleYear(year)}
                    >
                        <span className={`arrow ${expandedYears[year] ? 'expanded' : 'collapsed'}`}>
                            {expandedYears[year] ? '▼' : '▶'}
                        </span>
                        <span className="year-text">{year}</span>
                    </div>

                    {expandedYears[year] && (
                        <div className="months-container">
                            {/* Generate months, but for 2024 start from August */}
                            {Array.from({ length: 12 }, (_, i) => i)
                                .filter(monthIndex => year !== '2024' || monthIndex >= 7) // Start from August for 2024
                                .map(monthIndex => {
                                    const isActive =
                                        currentYear === year &&
                                        currentMonth === monthIndex;

                                    return (
                                        <div
                                            key={monthIndex}
                                            className={`month-item ${isActive ? 'active' : ''}`}
                                            onClick={() => handleMonthSelectAndClose(year, monthIndex)}
                                        >
                                            {getMonthName(monthIndex)}
                                        </div>
                                    );
                                })
                            }
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
};

const WorkoutChart = () => {
    console.log("WorkoutChart component rendered");
    const chartRef = useRef(null);
    const chartInstance = useRef(null);

    // Mobile: locked y-axis labels (rendered as plain HTML next to the scrollable main chart)
    const [yAxisLabels, setYAxisLabels] = useState([]);

    // State variables
    const [page, setPage] = useState('chart'); // 'chart' | 'stats' | 'body' | 'running' | 'measurements'
    const [mode, setMode] = useState('strength'); // 'strength' | 'cardio' | 'weight' | 'calories'

    // Strength <-> cardio share the left toggle (and Tab). Weight and Calories
    // are dedicated buttons on the right; entering either remembers which of
    // the two you came from so leaving returns you there.
    const modeLabel = { strength: 'Strength', cardio: 'Cardio', weight: 'Weight', calories: 'Calories' };
    const SIDE_MODES = ['weight', 'calories'];
    const isSideMode = (m) => SIDE_MODES.includes(m);
    const lastNonWeightMode = useRef('strength');

    const toggleSideMode = (target) => {
        if (mode !== target) {
            if (!isSideMode(mode)) lastNonWeightMode.current = mode;
            setMode(target);
        } else {
            setMode(lastNonWeightMode.current);
        }
        if (chartInstance.current) chartInstance.current.options.scales.y.reverse = false;
    };

    // Returning from Stats remounts the canvas, but chartInstance still points
    // at the OLD (unmounted) canvas — destroy it so the next updateChart()
    // recreates the chart on the fresh canvas. Runs after render, so
    // chartRef.current is already the new canvas.
    useEffect(() => {
        if (page === 'chart' && chartInstance.current) {
            chartInstance.current.destroy();
            chartInstance.current = null;
            updateChart();
            updateChartMode();
        }
    }, [page]);
    const [metricType, setMetricType] = useState('distance');
    const [exercises, setExercises] = useState({}); //list of exercises pulled from firebase
    const [workouts, setWorkouts] = useState({});   //list of workouts pulled from firebase
    const lastToggleActivityRef = useRef(null);
    const [searchTerm, setSearchTerm] = useState('');

    // Mobile drawer state
    const [isDateDrawerOpen, setIsDateDrawerOpen] = useState(false);
    const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
    const [isMonthDropdownOpen, setIsMonthDropdownOpen] = useState(false);
    const closeAllDrawers = () => {
        setIsDateDrawerOpen(false);
        setIsFilterDrawerOpen(false);
        setIsMonthDropdownOpen(false);
    };

    // Month list for the title-tap dropdown — most recent first, down to the
    // earliest month we have data for (Aug 2024).
    const monthDropdownOptions = useMemo(() => {
        const options = [];
        const today = new Date();
        let year = today.getFullYear();
        let month = today.getMonth();
        while (year > 2024 || (year === 2024 && month >= 7)) {
            options.push({ year, month });
            if (month === 0) { month = 11; year--; } else { month--; }
        }
        return options;
    }, []);

    // Track viewport so chart options (legend, y-axis labels) can adapt
    const [isMobileView, setIsMobileView] = useState(() => {
        if (typeof window === 'undefined') return false;
        return window.matchMedia('(max-width: 820px)').matches;
    });
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const mq = window.matchMedia('(max-width: 820px)');
        const handler = (e) => setIsMobileView(e.matches);
        if (mq.addEventListener) mq.addEventListener('change', handler);
        else mq.addListener(handler);
        return () => {
            if (mq.removeEventListener) mq.removeEventListener('change', handler);
            else mq.removeListener(handler);
        };
    }, []);

    // When the viewport crosses the mobile/desktop boundary, the chart needs different
    // creation-time options (y-axis labels, title, legend visibility). Destroy so the
    // next updateChart() recreates with the correct options.
    const lastIsMobileViewRef = useRef(isMobileView);
    useEffect(() => {
        if (lastIsMobileViewRef.current !== isMobileView) {
            if (chartInstance.current) {
                chartInstance.current.destroy();
                chartInstance.current = null;
            }
            lastIsMobileViewRef.current = isMobileView;
        }
    }, [isMobileView]);

    // Reflow the locked y-axis labels when the window resizes (chart redraws cause refresh too)
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const handler = () => {
            if (typeof requestAnimationFrame !== 'undefined') {
                requestAnimationFrame(() => {
                    if (!chartInstance.current) return;
                    const yScale = chartInstance.current.scales?.y;
                    if (!yScale || !yScale.ticks) return;
                    const cb = yScale.options?.ticks?.callback;
                    const next = yScale.ticks.map((t, i) => {
                        let label;
                        try {
                            label = cb ? cb.call(yScale, t.value, i, yScale.ticks) : String(t.value);
                        } catch (_) { label = String(t.value); }
                        if (Array.isArray(label)) label = label[0];
                        if (label === '' || label == null) return null;
                        const pixel = yScale.getPixelForValue(t.value);
                        if (!Number.isFinite(pixel)) return null;
                        return { value: t.value, label: String(label), pixel };
                    }).filter(Boolean);
                    setYAxisLabels(next);
                });
            }
        };
        window.addEventListener('resize', handler);
        window.addEventListener('orientationchange', handler);
        return () => {
            window.removeEventListener('resize', handler);
            window.removeEventListener('orientationchange', handler);
        };
    }, []);

    const [cardioExercises, setCardioExercises] = useState({});
    const [cardioWorkouts, setCardioWorkouts] = useState({});
    const [selectedCardioActivities, setSelectedCardioActivities] = useState([]);

    // Weight mode: weightLog/<YYYY-MM-DD>/<unix ts> -> { lbs, kg, time }
    // (written by the Withings pipeline), fetched per selected month.
    const [weightEntries, setWeightEntries] = useState({});

    // Calorie mode: calorieLog/<YYYY-MM-DD>/<pushId> -> { kcal, time } for the
    // month, plus the whole (tiny) calorieGoals map. Goals are date-keyed and
    // effective-from, so each day is measured against the goal in force then.
    const [calorieEntries, setCalorieEntries] = useState({});
    const [calorieGoals, setCalorieGoals] = useState({});
    const [goalDraft, setGoalDraft] = useState('');
    const [goalStatus, setGoalStatus] = useState(null); // {ok, text}
    // RTDB reads are public but writes require auth, so the goal editor only
    // saves when the page was opened with a custom token (widget / Electron).
    const [canWriteGoal, setCanWriteGoal] = useState(false);

    // ... [rest of existing state and useEffects]

    // Filter activities based on search term
    const [dateRange, setDateRange] = useState(() => {
        const now = new Date();
        const startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
        const endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        // day 0 of next month = last day of current month
        return { startDate, endDate };
    });

    // Muscle groups definition (from your original code)
    const muscleGroups = {
        "Calisthenics": { color: "#b4a4da", order: 1 },
        "Chest": { color: "#f44336", order: 2 },
        "Back": { color: "#ea9999", order: 3 },
        "Delts": { color: "#ffad3f", order: 4 },
        "Arms": { color: "#93c47d", order: 5 },
        "Upper Legs": { color: "#6d9eeb", order: 6 },
        "Lower Legs": { color: "#cadcfd", order: 7 }
    };



    const [selectedGroups, setSelectedGroups] = useState(Object.keys(muscleGroups));
    const labelColors = ['#b4a4da', '#f44336', '#ea9999', '#ffad3f', '#93c47d', '#6c9eeb', '#cadcfd'];
    const CalisthenicsList = new Set(["Dips", "Push Ups", "Pull Ups", "Chin Ups", "Nordic Curls", "Sit Ups", "Hangs"]);

    const [filteredActivities, setFilteredActivities] = useState([]);
    const [selectedActivities, setSelectedActivities] = useState([]);

    // Initialize muscle groups state
    // Initialize muscle groups state
    useEffect(() => {
        if (selectedGroups.length === 0) {
            setSelectedGroups(Object.keys(muscleGroups));
        }

        // Fetch exercises data
        console.log("initializing exercises");
        const exercisesRef = ref(database, 'exercises');
        const unsubscribe = onValue(exercisesRef, (snapshot) => {
            const data = snapshot.val() || {};
            setExercises(data);
        });

        // Fetch cardio exercises
        const cardioExercisesRef = ref(database, 'cardioExercises');
        const cardioUnsubscribe = onValue(cardioExercisesRef, (snapshot) => {
            const data = snapshot.val() || {};
            setCardioExercises(data);

            // Initialize selected cardio activities
            if (Object.keys(data).length > 0 && selectedCardioActivities.length === 0) {
                setSelectedCardioActivities(Object.keys(data));
            }
        });

        return () => {
            unsubscribe();
            cardioUnsubscribe();
        };
    }, []);

    // Sign in with the custom token the widget/Electron appends to the URL, so
    // the goal editor can write. Charts still read fine without it. The token
    // is stripped from the address bar once consumed.
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        // googleIdToken: the phone's Google sign-in (current). authToken: a
        // custom token, still accepted from older callers.
        const googleIdToken = params.get('googleIdToken');
        const token = params.get('authToken');
        const signIn = googleIdToken
            ? signInWithCredential(auth, GoogleAuthProvider.credential(googleIdToken))
            : token ? signInWithCustomToken(auth, token) : null;
        if (signIn) {
            signIn.catch(err => console.warn('URL-token sign-in failed:', err.message));
            params.delete('authToken');
            params.delete('googleIdToken');
            const rest = params.toString();
            window.history.replaceState({}, '',
                window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
        }
        return onAuthStateChanged(auth, user => setCanWriteGoal(!!user));
    }, []);

    // Watch VO2 max readings for the cardio tooltips. Kept in a ref so a chart
    // built before they load still finds them on hover.
    const vo2Readings = useRef([]);
    useEffect(() => onValue(ref(database, 'samsungHealth/vo2max'), (snapshot) => {
        vo2Readings.current = Object.values(snapshot.val() || {})
            .filter(v => v.value && v.date)
            .sort((a, b) => a.date.localeCompare(b.date) || (a.timeMs || 0) - (b.timeMs || 0));
    }, () => {}), []);

    // 'YYYYMMDD' -> { value, date, sameDay } from the watch, or null
    const vo2ForDay = (dateKey) => {
        const day = `${dateKey.slice(0, 4)}-${dateKey.slice(4, 6)}-${dateKey.slice(6, 8)}`;
        const upTo = vo2Readings.current.filter(v => v.date <= day);
        const last = upTo[upTo.length - 1];
        if (!last) return null;
        if (last.date === day) return { value: last.value, date: last.date, sameDay: true };
        const ageDays = (Date.parse(day) - Date.parse(last.date)) / 86400000;
        return ageDays <= VO2_MAX_AGE_DAYS ? { value: last.value, date: last.date, sameDay: false } : null;
    };

    // calorieGoals is a tiny date->kcal map; keep it live regardless of mode so
    // the editor and the chart's goal line always agree.
    useEffect(() => {
        return onValue(ref(database, 'calorieGoals'), (snapshot) => {
            setCalorieGoals(snapshot.val() || {});
        }, () => {});
    }, [canWriteGoal]); // signed in = can read; a denied read cancels the listener

    // Monthly weight goals: weightGoals/<YYYY-MM> = target lbs. Optional per
    // month (no key = no goal). Kept apart from goals/<YYYY-MM>, which the
    // DataStudio and the advisor read as hour / day goals.
    const [weightGoals, setWeightGoals] = useState({});
    const [weightGoalDraft, setWeightGoalDraft] = useState('');
    const [weightGoalStatus, setWeightGoalStatus] = useState(null);
    const [stripEditing, setStripEditing] = useState(false);
    useEffect(() => onValue(ref(database, 'weightGoals'), (snapshot) => {
        setWeightGoals(snapshot.val() || {});
    }, () => {}), [canWriteGoal]);

    // The goal strip shows on every tab, so it reads the month's weigh-ins and
    // today's calories itself (the charts only load their own mode's data).
    const [stripWeights, setStripWeights] = useState({});
    const [todayCalories, setTodayCalories] = useState(null);
    useEffect(() => {
        const y = dateRange.startDate.getFullYear();
        const m = String(dateRange.startDate.getMonth() + 1).padStart(2, '0');
        return onValue(query(ref(database, 'weightLog'), orderByKey(), startAt(`${y}-${m}-01`), endAt(`${y}-${m}-31`)),
            (snapshot) => setStripWeights(snapshot.val() || {}), () => {});
    }, [dateRange, canWriteGoal]);
    useEffect(() => {
        const n = new Date();
        const key = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
        return onValue(ref(database, `calorieLog/${key}`), (snapshot) => {
            const v = snapshot.val() || {};
            setTodayCalories(Object.values(v).reduce((a, e) => a + (e && typeof e.kcal === 'number' ? e.kcal : 0), 0));
        }, () => {});
    }, [canWriteGoal]);

    // Add this useEffect near the other useEffects in your WorkoutChart component
    useEffect(() => {
        const handleKeyDown = (event) => {
            if (!event.ctrlKey && event.key === 'Tab') {
                event.preventDefault(); // Prevent default browser tab switching

                // Tab toggles strength <-> cardio only. Weight is never
                // ENTERED via Tab — but pressing Tab while on the weight
                // graph exits back to the last strength/cardio mode.
                setMode(prevMode => {
                    // Reset Y-axis reverse when switching modes
                    if (chartInstance.current) {
                        chartInstance.current.options.scales.y.reverse = false;
                    }

                    if (isSideMode(prevMode)) return lastNonWeightMode.current;
                    return prevMode === 'strength' ? 'cardio' : 'strength';
                });
            }
        };

        // Add event listener
        document.addEventListener('keydown', handleKeyDown);

        // Cleanup function to remove event listener
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, []); // Empty dependency array since we only want to set this up once

    // Fetch workouts based on date range
    // Add this fix to the useEffect for fetching workouts based on date range
    // Fetch workouts based on date range and current mode
    useEffect(() => {
        if (chartInstance.current) {
            // Update x-axis min and max when month changes
            chartInstance.current.options.scales.x.min = new Date(dateRange.startDate.getFullYear(), dateRange.startDate.getMonth(), 1).getTime();
            chartInstance.current.options.scales.x.max = new Date(dateRange.startDate.getFullYear(), dateRange.startDate.getMonth() + 1, 0).getTime();
        }

        if (!dateRange.startDate || !dateRange.endDate) return;

        // Reset legend filtering when changing months
        setSelectedGroups(Object.keys(muscleGroups));
        lastToggleActivityRef.current = null;

        // Get year and month for the path
        const year = dateRange.startDate.getFullYear().toString();
        const month = (dateRange.startDate.getMonth() + 1).toString().padStart(2, '0');

        if (mode === 'strength') {
            // Fetch strength workouts
            console.log(`Fetching strength workouts for ${year}/${month}`);
            const monthWorkoutsRef = ref(database, `workouts/${year}/${month}`);

            const unsubscribe = onValue(monthWorkoutsRef, (snapshot) => {
                const monthData = snapshot.val() || {};
                setWorkouts(monthData);
            });

            return () => unsubscribe();
        } else if (mode === 'cardio') {
            // Fetch cardio workouts
            console.log(`Fetching cardio workouts for ${year}/${month}`);
            const cardioMonthRef = ref(database, `cardio/${year}/${month}`);

            const unsubscribe = onValue(cardioMonthRef, (snapshot) => {
                const monthData = snapshot.val() || {};
                setCardioWorkouts(monthData);
            });

            return () => unsubscribe();
        } else if (mode === 'calories') {
            // Same YYYY-MM-DD key shape as weightLog, so the same range works.
            console.log(`Fetching calorie log for ${year}-${month}`);
            const calorieQuery = query(
                ref(database, 'calorieLog'),
                orderByKey(),
                startAt(`${year}-${month}-01`),
                endAt(`${year}-${month}-31`)
            );

            const unsubscribe = onValue(calorieQuery, (snapshot) => {
                setCalorieEntries(snapshot.val() || {});
            });

            return () => unsubscribe();
        } else {
            // Fetch weight log for the month — keys are YYYY-MM-DD, so an
            // orderByKey range covers exactly the selected month.
            console.log(`Fetching weight log for ${year}-${month}`);
            const weightQuery = query(
                ref(database, 'weightLog'),
                orderByKey(),
                startAt(`${year}-${month}-01`),
                endAt(`${year}-${month}-31`)
            );

            const unsubscribe = onValue(weightQuery, (snapshot) => {
                setWeightEntries(snapshot.val() || {});
            });

            return () => unsubscribe();
        }
    }, [dateRange, mode, canWriteGoal]); // re-fetch once signed in

    // Process data and update chart
    useEffect(() => {
        if ((mode === 'strength' && Object.keys(exercises).length === 0) ||
            (mode === 'cardio' && Object.keys(cardioExercises).length === 0)) {
            return; // Only wait for appropriate exercises to load (weight mode has no prerequisites)
        }

        console.log(`Updating chart for ${mode} mode with ${metricType} metric type`);
        updateChart();
        updateChartMode(); // Add this line
    }, [
        exercises,
        workouts,
        cardioExercises,
        cardioWorkouts,
        weightEntries,
        // Without these the calorie chart paints once (empty) and never
        // repaints when the log arrives — the summary panel still updated,
        // which made it look like the data was there but unplotted.
        calorieEntries,
        calorieGoals,
        weightGoals,
        selectedActivities,
        selectedCardioActivities,
        selectedGroups,
        mode,
        metricType,
        isMobileView
    ]);


    const displayedActivities = useMemo(() => {
        if (mode === 'strength') {
            return filteredActivities.filter(activity =>
                activity.name.toLowerCase().includes(searchTerm.toLowerCase())
            );
        } else {
            // In cardio mode, return cardio exercises
            return Object.entries(cardioExercises)
                .filter(([id, exercise]) =>
                    exercise.name.toLowerCase().includes(searchTerm.toLowerCase())
                )
                .map(([id, exercise]) => ({
                    id,
                    name: exercise.name,
                    selected: selectedCardioActivities.includes(id)
                }));
        }
    }, [
        mode,
        filteredActivities,
        cardioExercises,
        selectedCardioActivities,
        searchTerm
    ]);


    useEffect(() => {
        console.log("updating filtered activities");

        // Store current filter state before updating
        const currentSelectedIds = new Set(selectedActivities);
        const isFilteringByLegend = selectedGroups.length < Object.keys(muscleGroups).length; // FIX: Changed from length === 1
        const currentLegendFilter = selectedGroups; // FIX: Store all selected groups, not just one

        // Detect if we're in "ONLY" mode - a single selected activity
        const isInOnlyMode = currentSelectedIds.size === 1 && filteredActivities.length > 1;

        // Reset everything if workouts object is empty
        if (Object.keys(workouts).length === 0) {
            console.log("No workouts found for this month - clearing filters panel");
            setFilteredActivities([]);
            setSelectedActivities([]);
            return;
        }

        // Check if exercises data is loaded
        if (Object.keys(exercises).length === 0) return;

        // Get the list of exercises that exist in the current month's workouts
        const exercisesInCurrentMonth = new Set();

        // Loop through all workouts for the current month
        Object.keys(workouts).forEach(dateKey => {
            const exercisesForDate = workouts[dateKey];
            // Add each exercise ID to our set
            Object.keys(exercisesForDate).forEach(exerciseId => {
                exercisesInCurrentMonth.add(exerciseId);
            });
        });

        // If we found no exercises in this month, clear the filters
        if (exercisesInCurrentMonth.size === 0) {
            console.log("No exercises found in workouts for this month");
            setFilteredActivities([]);
            setSelectedActivities([]);
            return;
        }

        // Create a map of previous activity states for reference
        const previousActivityMap = new Map();
        filteredActivities.forEach(activity => {
            previousActivityMap.set(activity.id, {
                selected: activity.selected,
                muscleGroup: activity.muscleGroup
            });
        });

        // Transform only the exercises that exist in the current month
        let activitiesList = Array.from(exercisesInCurrentMonth)
            .filter(exerciseId => exercises[exerciseId]) // Make sure the exercise exists in our exercises object
            .map(exerciseId => {
                const exercise = exercises[exerciseId];
                const previous = previousActivityMap.get(exerciseId);
                const isNewActivity = !previous; // This is a newly added activity

                // Determine if this activity should be selected based on your rules:
                let shouldBeSelected;

                if (isInOnlyMode) {
                    // If in ONLY mode, only the single previously selected activity should be selected
                    shouldBeSelected = currentSelectedIds.has(exerciseId);
                } else if (isFilteringByLegend) {
                    // FIX: Check if the exercise belongs to any of the selected groups
                    const belongsToFilteredGroup = selectedGroups.includes(exercise.muscleGroup);
                    const hasPartialSelectionInGroup = filteredActivities.some(a =>
                        selectedGroups.includes(a.muscleGroup) && !a.selected
                    );

                    shouldBeSelected = belongsToFilteredGroup &&
                        (!isNewActivity || !hasPartialSelectionInGroup);
                } else {
                    // Normal case - maintain previous selection, new items are selected
                    shouldBeSelected = isNewActivity || (previous && previous.selected);
                }

                return {
                    id: exerciseId,
                    name: exercise.name,
                    muscleGroup: exercise.muscleGroup,
                    selected: shouldBeSelected
                };
            });

        // FIX: If filtering by legend, only show activities from the selected muscle groups
        if (isFilteringByLegend) {
            activitiesList = activitiesList.filter(activity =>
                selectedGroups.includes(activity.muscleGroup)
            );
        }

        // Sort by muscle group and then by name for better organization
        activitiesList.sort((a, b) => {
            // First sort by muscle group order
            const groupOrderA = muscleGroups[a.muscleGroup]?.order || 999;
            const groupOrderB = muscleGroups[b.muscleGroup]?.order || 999;

            if (groupOrderA !== groupOrderB) {
                return groupOrderA - groupOrderB;
            }

            // Then by name
            return a.name.localeCompare(b.name);
        });

        // Update the filtered activities
        setFilteredActivities(activitiesList);

        // Update selectedActivities to match
        const newSelectedActivities = activitiesList
            .filter(a => a.selected)
            .map(a => a.id);

        setSelectedActivities(newSelectedActivities);

        console.log("Filtered activities updated:", activitiesList);
        console.log("Selected activities updated:", newSelectedActivities);
    }, [exercises, workouts, dateRange, selectedGroups, filteredActivities.length]);

    const handleActivityToggle = (activityId) => {
        // If in cardio mode, handle cardio activities
        if (mode === 'cardio') {
            // Check if this is the last selected activity and if we're trying to uncheck it
            if (selectedCardioActivities.length === 1 && selectedCardioActivities[0] === activityId) {
                // If unchecking the last selected cardio activity, select all cardio activities
                console.log("Selecting all cardio activities");
                setSelectedCardioActivities(Object.keys(cardioExercises));
            } else {
                // Normal toggle behavior
                setSelectedCardioActivities(prev => {
                    if (prev.includes(activityId)) {
                        // Remove if already selected
                        return prev.filter(id => id !== activityId);
                    } else {
                        // Add if not selected
                        return [...prev, activityId];
                    }
                });
            }

            // Update chart immediately
            updateChart();
            return;
        }

        // Existing strength mode logic
        const isLastSelected = selectedActivities.length === 1 && selectedActivities[0] === activityId;

        // Get the current activity and its muscle group
        const activity = filteredActivities.find(a => a.id === activityId);
        if (!activity) return;

        // Check if we're currently filtered to specific muscle groups from legend
        const isFilteredByLegend = selectedGroups.length < Object.keys(muscleGroups).length;
        const currentFilterGroups = selectedGroups; // All currently selected groups

        if (isLastSelected) {
            // If unchecking the last selected exercise

            if (isFilteredByLegend) {
                // If we're filtered by legend, only select all activities from the current muscle groups
                const activitiesInGroups = filteredActivities.filter(a =>
                    currentFilterGroups.includes(a.muscleGroup)
                );

                // Set all activities in these groups to selected
                setFilteredActivities(prev => prev.map(activity => ({
                    ...activity,
                    selected: currentFilterGroups.includes(activity.muscleGroup)
                })));

                // Update selectedActivities to include all IDs from the filtered groups
                setSelectedActivities(activitiesInGroups.map(a => a.id));

                console.log("Selecting all activities in current filtered groups:", currentFilterGroups);
            } else {
                // If not filtered by legend, select all activities (original behavior)
                setFilteredActivities(prev => prev.map(activity => ({
                    ...activity,
                    selected: true
                })));

                const allActivityIds = filteredActivities.map(a => a.id);
                setSelectedActivities(allActivityIds);

                console.log("Selecting all activities (no legend filter)");
            }
            return;
        }

        console.log("activityToggle", activityId);

        // Create a new array of selected or deselected activities
        let newSelectedActivities;
        if (selectedActivities.includes(activityId)) {
            // Removing this activity
            newSelectedActivities = selectedActivities.filter(id => id !== activityId);
        } else {
            // Adding this activity
            newSelectedActivities = [...selectedActivities, activityId];
        }

        // Update the filteredActivities to match
        setFilteredActivities(prev => prev.map(act => ({
            ...act,
            selected: newSelectedActivities.includes(act.id)
        })));

        // Update selectedActivities
        setSelectedActivities(newSelectedActivities);

        // DON'T update muscle groups when toggling individual activities
        // The muscle group selection should remain independent of individual activity selection
        // Remove this entire block that was causing the unwanted muscle group filtering

        console.log("Updated selectedActivities:", newSelectedActivities);
        console.log("Legend filter active:", isFilteredByLegend ? currentFilterGroups : "none");
    };

    const handleOnlyClick = (activityId) => {
        console.log("handleOnlyClick", activityId);

        // Handle cardio mode
        if (mode === 'cardio') {
            // Select only this cardio activity
            setSelectedCardioActivities([activityId]);

            // Update chart immediately
            updateChart();
            return;
        }

        // Original strength mode logic
        const clickedActivity = filteredActivities.find(a => a.id === activityId);
        if (!clickedActivity) return;

        // Update filteredActivities to select only this one
        setFilteredActivities(prev => prev.map(activity => ({
            ...activity,
            selected: activity.id === activityId
        })));

        // Update selectedActivities
        setSelectedActivities([activityId]);

        // REMOVE THIS LINE - Don't change selectedGroups (legend)
        // setSelectedGroups([clickedActivity.muscleGroup]);
    };

    const getCardioIconPath = (exerciseId) => {
        const exercise = cardioExercises[exerciseId];
        if (!exercise) return null;

        const pointStyle = exercise.pointStyle || 'circle';
        const backgroundColor = exercise.backgroundColor || '#ffffff';
        const needsStrokeVersion = backgroundColor === '#000000';
        const borderColor = exercise.borderColor;
        console.log("borderColor", borderColor);
        // Map pointStyle to shape component
        let groupPrefix;
        switch (borderColor) {
            case "#b5a4da":
                groupPrefix = 'Calisthenics_';
                break;
            case "#f44336":
                groupPrefix = 'Chest_';
                break;
            case "#ea9999":
                groupPrefix = 'Back_';
                break;
            case "#ffad3f":
                groupPrefix = 'Delts_';
                break;
            case "#93c47d":
                groupPrefix = 'Arms_';
                break;
            case "#6d9eeb":
                groupPrefix = 'Upper Legs_';
                break;
            case "#cadcfd":
                groupPrefix = 'Lower Legs_';
                break;
        }

        let shapeComponent;
        switch (pointStyle.toLowerCase()) {
            case 'triangle':
                shapeComponent = needsStrokeVersion ? 'TriangleStroke' : 'Triangle';
                break;
            case 'rectrot':
                shapeComponent = needsStrokeVersion ? 'RectRotStroke' : 'RectRot';
                break;
            case 'rect':
                shapeComponent = needsStrokeVersion ? 'RectStroke' : 'Rect';
                break;
            case 'rectrounded':
                shapeComponent = needsStrokeVersion ? 'RectRoundedStroke' : 'RectRounded';
                break;
            case 'cross':
                shapeComponent = 'Cross';
                break;
            case 'crossrot':
                shapeComponent = 'CrossRot';
                break;
            case 'circle':
            default:
                shapeComponent = needsStrokeVersion ? 'CircleStroke' : 'Circle';
                break;
        }

        // Use Lower Legs prefix for cardio icons

        // Construct the filename and URL
        const fileName = `${groupPrefix}${shapeComponent}.svg`;
        const safeFile = encodeURIComponent(fileName);

        return `${process.env.PUBLIC_URL}/icons/${safeFile}`;
    };

    // Add this function near the top of your component
    const getExerciseIconPath = (exercise) => {
        if (!exercise) return null;

        const muscleGroup = exercise.muscleGroup;
        const pointStyle = exercise.pointStyle || 'circle'; // comes from your Firebase data
        const backgroundColor = exercise.backgroundColor || '#ffffff';

        // Determine if we need the “stroke” version (for a black BG)
        const needsStrokeVersion = backgroundColor === '#000000';

        // Map pointStyle to the shape component name
        let shapeComponent;
        switch (pointStyle.toLowerCase()) {
            case 'triangle':
                shapeComponent = needsStrokeVersion ? 'TriangleStroke' : 'Triangle';
                break;
            case 'rectrot':
                shapeComponent = needsStrokeVersion ? 'RectRotStroke' : 'RectRot';
                break;
            case 'rect':
                shapeComponent = needsStrokeVersion ? 'RectStroke' : 'Rect';
                break;
            case 'rectrounded':
                shapeComponent = needsStrokeVersion ? 'RectRoundedStroke' : 'RectRounded';
                break;
            case 'cross':
                shapeComponent = 'Cross';
                break;
            case 'crossrot':
                shapeComponent = 'CrossRot';
                break;
            case 'circle':
            default:
                shapeComponent = needsStrokeVersion ? 'CircleStroke' : 'Circle';
                break;
        }

        // Map muscleGroup to the filename prefix
        let groupPrefix;
        switch (muscleGroup) {
            case 'Calisthenics':
                groupPrefix = 'Calisthenics_';
                break;
            case 'Chest':
                groupPrefix = 'Chest_';
                break;
            case 'Back':
                groupPrefix = 'Back_';
                break;
            case 'Delts':
                groupPrefix = 'Delts_';
                break;
            case 'Arms':
                groupPrefix = 'Arms_';
                break;
            case 'Upper Legs':
                groupPrefix = 'Upper Legs_';
                break;
            case 'Lower Legs':
                groupPrefix = 'Lower Legs_';
                break;
            default:
                groupPrefix = '';
        }

        // Construct filename and URL-encode it (handles spaces/case)
        const fileName = `${groupPrefix}${shapeComponent}.svg`;
        const safeFile = encodeURIComponent(fileName);

        // Use PUBLIC_URL so it respects your “homepage” path
        return `${process.env.PUBLIC_URL}/icons/${safeFile}`;
    };

    // ----- Mobile locked y-axis (rendered as positioned HTML, not a second Chart instance) -----
    // Reads tick value/label/pixel directly from the main chart's resolved y-scale and
    // renders them in a fixed-width column next to the horizontally-scrolling chart.
    const refreshYAxisLabels = () => {
        if (!chartInstance.current) return;
        const yScale = chartInstance.current.scales?.y;
        if (!yScale || !yScale.ticks) return;

        const cb = yScale.options?.ticks?.callback;
        const next = yScale.ticks.map((t, i) => {
            let label;
            try {
                label = cb ? cb.call(yScale, t.value, i, yScale.ticks) : String(t.value);
            } catch (_) {
                label = String(t.value);
            }
            if (Array.isArray(label)) label = label[0];
            if (label === '' || label == null) return null;
            const pixel = yScale.getPixelForValue(t.value);
            if (!Number.isFinite(pixel)) return null;
            return { value: t.value, label: String(label), pixel };
        }).filter(Boolean);

        setYAxisLabels(next);
    };

    // Tap a colored dot in the compact mobile legend (mirrors desktop legend onClick semantics)
    const handleMobileLegendClick = (clickedGroup) => {
        let newGroups;
        const allGroups = Object.keys(muscleGroups);
        if (selectedGroups.length === 1 && selectedGroups[0] === clickedGroup) {
            newGroups = allGroups;
            lastToggleActivityRef.current = null;
        } else if (selectedGroups.length === allGroups.length) {
            newGroups = [clickedGroup];
            lastToggleActivityRef.current = clickedGroup;
        } else if (selectedGroups.includes(clickedGroup)) {
            newGroups = selectedGroups.filter(g => g !== clickedGroup);
            if (newGroups.length === 0) newGroups = allGroups;
        } else {
            newGroups = [...selectedGroups, clickedGroup];
        }
        setSelectedGroups(newGroups);

        // Sync the activity list to match new group selection
        const exercisesInCurrentMonth = new Set();
        Object.keys(workouts).forEach(dateKey => {
            Object.keys(workouts[dateKey]).forEach(exerciseId => {
                exercisesInCurrentMonth.add(exerciseId);
            });
        });
        const filteredList = Array.from(exercisesInCurrentMonth)
            .filter(eid => exercises[eid] && newGroups.includes(exercises[eid].muscleGroup))
            .map(eid => ({
                id: eid,
                name: exercises[eid].name,
                muscleGroup: exercises[eid].muscleGroup,
                selected: true
            }));
        filteredList.sort((a, b) => {
            const oa = muscleGroups[a.muscleGroup]?.order || 999;
            const ob = muscleGroups[b.muscleGroup]?.order || 999;
            return oa !== ob ? oa - ob : a.name.localeCompare(b.name);
        });
        setFilteredActivities(filteredList);
        setSelectedActivities(filteredList.map(a => a.id));
    };

    const updateChart = () => {
        console.log(`updateChart - mode: ${mode}, metricType: ${metricType}`);

        today = new Date();
        currentDay = today.getDate().toString();
        isCurrentMonth = (
            today.getMonth() === dateRange.startDate.getMonth() &&
            today.getFullYear() === dateRange.startDate.getFullYear()
        );

        const chartContext = chartRef.current?.getContext('2d');
        if (!chartContext) return;

        // Weight mode is a line chart; strength/cardio share a bubble chart.
        // Chart.js can't change type in place — destroy across the boundary
        // so the mode's update function recreates with the right type.
        if (chartInstance.current) {
            const wantedType = isSideMode(mode) ? 'line' : 'bubble';
            if (chartInstance.current.config.type !== wantedType) {
                chartInstance.current.destroy();
                chartInstance.current = null;
            }
        }

        if (mode === 'strength') {
            updateStrengthChart();
        } else if (mode === 'cardio') {
            // Cardio reuses the bubble chart and only has an update path —
            // the create path lives in updateStrengthChart. Coming from
            // weight mode the instance was just destroyed, so build the
            // bubble first, then let cardio restyle it.
            if (!chartInstance.current) updateStrengthChart();
            updateCardioChart();
        } else if (mode === 'calories') {
            updateCalorieChart();
        } else {
            updateWeightChart();
        }

        // After the main chart's options/data are set, read the resolved y-scale tick
        // pixel positions for the locked HTML overlay (mobile portrait).
        if (typeof requestAnimationFrame !== 'undefined') {
            requestAnimationFrame(refreshYAxisLabels);
        } else {
            refreshYAxisLabels();
        }
    };

    // Create modified chart configuration when switching modes
    const updateChartMode = () => {
        if (!chartInstance.current) return;

        if (isSideMode(mode)) {
            // Weight is a single dataset; calories draws its own legend
            // (intake vs goal) inside updateCalorieChart.
            chartInstance.current.options.plugins.legend.display = mode === 'calories';
            chartInstance.current.update();
            return;
        }

        if (mode === 'cardio') {
            // Hide all strength legend items and datasets
            chartInstance.current.data.datasets.forEach((dataset, i) => {
                if (dataset.label in muscleGroups) {
                    chartInstance.current.setDatasetVisibility(i, false);
                }
            });

            // Only display cardio data
            chartInstance.current.options.plugins.legend.display = false;
        } else {
            // Show strength legend items and update visibility based on selectedGroups
            chartInstance.current.options.plugins.legend.display = !isMobileView;
            chartInstance.current.data.datasets.forEach((dataset, i) => {
                chartInstance.current.setDatasetVisibility(i, selectedGroups.includes(dataset.label));
            });
        }

        chartInstance.current.update();
    };

    // Update chart with processed data
    // Modified updateChart function for new data structure
    const updateStrengthChart = () => {
        console.log("selectedActivities from update chart", selectedActivities);
        today = new Date();
        currentDay = today.getDate().toString();
        isCurrentMonth = (
            today.getMonth() === dateRange.startDate.getMonth() &&
            today.getFullYear() === dateRange.startDate.getFullYear()
        );

        const chartContext = chartRef.current?.getContext('2d');
        if (!chartContext) return;

        // Initialize data structure by muscle group
        const dict = {};
        Object.keys(muscleGroups).forEach(group => {
            dict[group] = [];
        });

        // Shape and color dictionaries
        let shapesDict = {};
        let borderColorDict = {};
        let backgroundColorDict = {};

        Object.keys(muscleGroups).forEach(group => {
            shapesDict[group] = [];
            borderColorDict[group] = [];
            backgroundColorDict[group] = [];
        });

        Object.keys(workouts).forEach(dateKey => {
            const exercisesForDate = workouts[dateKey];
            // For each exercise on this date
            Object.keys(exercisesForDate).forEach(exerciseId => {
                if (selectedActivities.length > 0 && !selectedActivities.includes(exerciseId)) {
                    return; // Skip this exercise
                }

                const workout = exercisesForDate[exerciseId];
                const exercise = exercises[exerciseId];

                if (exercise) {
                    const muscleGroup = exercise.muscleGroup;

                    // Group sets by weight to combine those with the same weight
                    const setsByWeight = {};

                    // Process sets and group by weight
                    workout.sets.forEach((set, setIndex) => {
                        const weight = set.weight;

                        if (!setsByWeight[weight]) {
                            setsByWeight[weight] = {
                                totalReps: 0,
                                reps: []
                            };
                        }

                        setsByWeight[weight].totalReps += set.reps;
                        setsByWeight[weight].reps.push(set.reps);
                    });

                    // Create data points for each unique weight
                    Object.keys(setsByWeight).forEach((weight, weightIndex) => {
                        const weightData = setsByWeight[weight];
                        const weightValue = parseInt(weight);

                        // Use corrected radius calculation that takes weight into account
                        const radius = calculateRadius(
                            weightData.totalReps,
                            weightValue,
                            CalisthenicsList.has(exercise.name)
                        );

                        // Create a single data point for each unique weight
                        if (CalisthenicsList.has(exercise.name)) {
                            const dataPoint = {
                                x: new Date(
                                    parseInt(dateKey.substring(0, 4)),    // Year
                                    parseInt(dateKey.substring(4, 6)) - 1, // Month (0-based)
                                    parseInt(dateKey.substring(6, 8))     // Day
                                ).getTime(),
                                y: weightData.totalReps, // Use totalReps for Y-axis for Calisthenics
                                r: radius,
                                workout: exercise.name,
                                weight: parseInt(weight),
                                totalReps: weightData.totalReps,
                                reps: weightData.reps,
                                notes: workout.notes,
                                dateKey: dateKey,
                                exerciseId: exerciseId
                            };
                            dict[muscleGroup].push(dataPoint);
                        } else {
                            // Regular exercises use weight for Y-axis
                            const dataPoint = {
                                x: new Date(
                                    parseInt(dateKey.substring(0, 4)),    // Year
                                    parseInt(dateKey.substring(4, 6)) - 1, // Month (0-based)
                                    parseInt(dateKey.substring(6, 8))     // Day
                                ).getTime(),
                                y: parseInt(weight),
                                r: radius,
                                workout: exercise.name,
                                weight: parseInt(weight),
                                totalReps: weightData.totalReps,
                                reps: weightData.reps,
                                notes: workout.notes,
                                dateKey: dateKey,
                                exerciseId: exerciseId
                            };
                            dict[muscleGroup].push(dataPoint);
                        }

                        shapesDict[muscleGroup].push(exercise.pointStyle);
                        borderColorDict[muscleGroup].push(exercise.borderColor);
                        backgroundColorDict[muscleGroup].push(exercise.backgroundColor);
                    });
                }
            });
        });

        // Create chart datasets
        const chartData = {
            datasets: []
        };

        let hasData = false;
        Object.keys(dict).forEach((key) => {
            if (dict[key].length > 0) {
                console.log("dict[key] ", dict[key]);
                hasData = true;
                const dataset = {
                    label: key,
                    data: dict[key],
                    backgroundColor: backgroundColorDict[key],
                    borderColor: borderColorDict[key],
                    pointStyle: shapesDict[key],
                    borderWidth: 1,
                    hidden: !selectedGroups.includes(key)
                };
                chartData.datasets.push(dataset);
            }
        });

        console.log("chartData", chartData);

        // Create or update chart
        if (chartInstance.current) {
            // Completely reset the Y-axis for strength mode
            chartInstance.current.options.scales.y.min = 0;
            chartInstance.current.options.scales.y.max = 300;
            chartInstance.current.options.scales.y.title.text = 'Weight';
            chartInstance.current.options.scales.y.ticks.stepSize = 25;

            // Restore strength mode callback for ticks
            chartInstance.current.options.scales.y.ticks.callback = function (value) {
                return value % 25 === 0 ? value : '';
            };

            // Reset any bounds/grace settings that might have been set in cardio mode
            chartInstance.current.options.scales.y.bounds = 'ticks';
            chartInstance.current.options.scales.y.grace = 0;

            // Re-apply afterBuildTicks function for strength mode
            chartInstance.current.options.scales.y.afterBuildTicks = function (axis) {
                axis.max += 5;
            };

            chartInstance.current.options.plugins.tooltip.callbacks = createTooltipCallback();
            // Update the data
            chartInstance.current.data = chartData;

            console.log("hasData " + hasData);
            if (!hasData) {
                // Clear any old points
                chartInstance.current.data.datasets = [];
                chartInstance.current.options.plugins.legend.display = false;
                console.log("No data for this month - clearing chart");
                // Optionally add a "no data" message to the chart
                chartInstance.current.options.plugins.title = {
                    display: true,
                    text: 'No workout data for this month',
                    color: '#888',
                    font: { size: 16 }
                };
            } else {
                // Make sure legend is visible when we have data (desktop only — on mobile we use the custom dot legend)
                chartInstance.current.options.plugins.legend.display = !isMobileView;
                chartInstance.current.options.plugins.title = {
                    display: false
                };
            }

            // re-bind legend click so it sees the latest `workouts`
            chartInstance.current.options.plugins.legend.labels.generateLabels = function (chart) {
                if (!chart.data.datasets) return [];

                // Get all muscle groups that have data in the current month
                const muscleGroupsWithData = new Set();

                // Check workouts to find all active muscle groups
                Object.keys(workouts).forEach(dateKey => {
                    const exercisesForDate = workouts[dateKey];

                    Object.keys(exercisesForDate).forEach(exerciseId => {
                        const exercise = exercises[exerciseId];
                        if (exercise && exercise.muscleGroup) {
                            muscleGroupsWithData.add(exercise.muscleGroup);
                        }
                    });
                });

                // Convert to array for easier manipulation
                const activeMuscleGroups = Array.from(muscleGroupsWithData);

                // Create labels for each active muscle group
                return activeMuscleGroups.map(groupKey => {
                    const groupColor = muscleGroups[groupKey]?.color || '#cccccc';
                    const isActive = selectedGroups.includes(groupKey);

                    // Find the dataset index for this muscle group (if it exists in the chart)
                    let datasetIndex = -1;
                    chart.data.datasets.forEach((dataset, i) => {
                        if (dataset.label === groupKey) {
                            datasetIndex = i;
                        }
                    });

                    return {
                        text: groupKey,
                        fillStyle: isActive ? groupColor : '#cccccc',
                        strokeStyle: 'transparent',
                        lineWidth: 0,
                        fontColor: isActive ? '#ffffff' : '#888888',
                        hidden: false,  // Never hide the legend item
                        datasetIndex: datasetIndex // Will be -1 if no corresponding dataset
                    };
                }).sort((a, b) => {
                    // Sort by the predefined muscle group order
                    const orderA = muscleGroups[a.text]?.order || 999;
                    const orderB = muscleGroups[b.text]?.order || 999;
                    return orderA - orderB;
                });
            };

            chartInstance.current.options.plugins.legend.onClick = (e, legendItem) => {
                console.log("legend click new", legendItem);
                console.log("selectedGroups", selectedGroups);
                console.log("Shift key pressed:", e.native.shiftKey);

                const clickedGroup = legendItem.text;

                // Check if shift key is held
                if (e.native.shiftKey) {
                    // Shift-click behavior: add/remove individual muscle groups
                    if (selectedGroups.includes(clickedGroup)) {
                        // Remove the clicked group
                        const newSelectedGroups = selectedGroups.filter(group => group !== clickedGroup);

                        // If this was the last group, select all groups instead
                        if (newSelectedGroups.length === 0) {
                            setSelectedGroups(Object.keys(muscleGroups));

                            // Make all activities visible and selected
                            const activitiesList = Array.from(
                                new Set(Object.values(workouts).flatMap(exercisesForDate =>
                                    Object.keys(exercisesForDate)
                                ))
                            )
                                .filter(exerciseId => exercises[exerciseId])
                                .map(exerciseId => {
                                    const exercise = exercises[exerciseId];
                                    return {
                                        id: exerciseId,
                                        name: exercise.name,
                                        muscleGroup: exercise.muscleGroup,
                                        selected: true
                                    };
                                });

                            // Sort activities
                            activitiesList.sort((a, b) => {
                                const groupOrderA = muscleGroups[a.muscleGroup]?.order || 999;
                                const groupOrderB = muscleGroups[b.muscleGroup]?.order || 999;

                                if (groupOrderA !== groupOrderB) {
                                    return groupOrderA - groupOrderB;
                                }

                                return a.name.localeCompare(b.name);
                            });

                            setFilteredActivities(activitiesList);
                            setSelectedActivities(activitiesList.map(a => a.id));

                            console.log("Last group removed - all groups now active");
                        } else {
                            // Update to new selected groups
                            setSelectedGroups(newSelectedGroups);

                            // Update activities to match the new selected groups
                            const exercisesInCurrentMonth = new Set();
                            Object.keys(workouts).forEach(dateKey => {
                                const exercisesForDate = workouts[dateKey];
                                Object.keys(exercisesForDate).forEach(exerciseId => {
                                    exercisesInCurrentMonth.add(exerciseId);
                                });
                            });

                            const filteredList = Array.from(exercisesInCurrentMonth)
                                .filter(exerciseId => {
                                    const exercise = exercises[exerciseId];
                                    return exercise && newSelectedGroups.includes(exercise.muscleGroup);
                                })
                                .map(exerciseId => {
                                    const exercise = exercises[exerciseId];
                                    return {
                                        id: exerciseId,
                                        name: exercise.name,
                                        muscleGroup: exercise.muscleGroup,
                                        selected: true
                                    };
                                });

                            filteredList.sort((a, b) => {
                                const groupOrderA = muscleGroups[a.muscleGroup]?.order || 999;
                                const groupOrderB = muscleGroups[b.muscleGroup]?.order || 999;

                                if (groupOrderA !== groupOrderB) {
                                    return groupOrderA - groupOrderB;
                                }

                                return a.name.localeCompare(b.name);
                            });

                            setFilteredActivities(filteredList);
                            setSelectedActivities(filteredList.map(a => a.id));

                            console.log("Removed group:", clickedGroup);
                        }
                    } else {
                        // Add the clicked group to existing selection
                        const newSelectedGroups = [...selectedGroups, clickedGroup];
                        setSelectedGroups(newSelectedGroups);

                        // Update activities to include the newly added group
                        const exercisesInCurrentMonth = new Set();
                        Object.keys(workouts).forEach(dateKey => {
                            const exercisesForDate = workouts[dateKey];
                            Object.keys(exercisesForDate).forEach(exerciseId => {
                                exercisesInCurrentMonth.add(exerciseId);
                            });
                        });

                        const filteredList = Array.from(exercisesInCurrentMonth)
                            .filter(exerciseId => {
                                const exercise = exercises[exerciseId];
                                return exercise && newSelectedGroups.includes(exercise.muscleGroup);
                            })
                            .map(exerciseId => {
                                const exercise = exercises[exerciseId];
                                return {
                                    id: exerciseId,
                                    name: exercise.name,
                                    muscleGroup: exercise.muscleGroup,
                                    selected: true
                                };
                            });

                        filteredList.sort((a, b) => {
                            const groupOrderA = muscleGroups[a.muscleGroup]?.order || 999;
                            const groupOrderB = muscleGroups[b.muscleGroup]?.order || 999;

                            if (groupOrderA !== groupOrderB) {
                                return groupOrderA - groupOrderB;
                            }

                            return a.name.localeCompare(b.name);
                        });

                        setFilteredActivities(filteredList);
                        setSelectedActivities(filteredList.map(a => a.id));

                        console.log("Added group:", clickedGroup);
                    }

                    // Clear the last toggle reference when using shift-click
                    lastToggleActivityRef.current = null;

                } else {
                    // Original click behavior (without shift)
                    // FIX: Check if clicking the only active group OR if it's the same as last toggle
                    if ((selectedGroups.length === 1 && selectedGroups[0] === clickedGroup) ||
                        lastToggleActivityRef.current === clickedGroup) {
                        // If clicking the only active group OR clicking the same group again, show all groups
                        lastToggleActivityRef.current = null;
                        setSelectedGroups(Object.keys(muscleGroups));

                        // Make all activities in original dataset visible and selected
                        const activitiesList = Array.from(
                            new Set(Object.values(workouts).flatMap(exercisesForDate =>
                                Object.keys(exercisesForDate)
                            ))
                        )
                            .filter(exerciseId => exercises[exerciseId])
                            .map(exerciseId => {
                                const exercise = exercises[exerciseId];
                                return {
                                    id: exerciseId,
                                    name: exercise.name,
                                    muscleGroup: exercise.muscleGroup,
                                    selected: true
                                };
                            });

                        // Sort activities as before
                        activitiesList.sort((a, b) => {
                            const groupOrderA = muscleGroups[a.muscleGroup]?.order || 999;
                            const groupOrderB = muscleGroups[b.muscleGroup]?.order || 999;

                            if (groupOrderA !== groupOrderB) {
                                return groupOrderA - groupOrderB;
                            }

                            return a.name.localeCompare(b.name);
                        });

                        setFilteredActivities(activitiesList);
                        setSelectedActivities(activitiesList.map(a => a.id));

                        console.log("All groups selected new click");
                    } else {
                        // If clicking a different group, show only that group
                        lastToggleActivityRef.current = clickedGroup;
                        setSelectedGroups([clickedGroup]);

                        // Filter the activities to only include ones from this muscle group
                        const exercisesInCurrentMonth = new Set();

                        // Get all exercise IDs from current month
                        Object.keys(workouts).forEach(dateKey => {
                            const exercisesForDate = workouts[dateKey];
                            Object.keys(exercisesForDate).forEach(exerciseId => {
                                exercisesInCurrentMonth.add(exerciseId);
                            });
                        });

                        // Filter to only activities of the clicked muscle group
                        const filteredList = Array.from(exercisesInCurrentMonth)
                            .filter(exerciseId =>
                                exercises[exerciseId] &&
                                exercises[exerciseId].muscleGroup === clickedGroup
                            )
                            .map(exerciseId => {
                                const exercise = exercises[exerciseId];
                                return {
                                    id: exerciseId,
                                    name: exercise.name,
                                    muscleGroup: exercise.muscleGroup,
                                    selected: true
                                };
                            });

                        // Sort the filtered activities
                        filteredList.sort((a, b) => a.name.localeCompare(b.name));

                        // Update state
                        setFilteredActivities(filteredList);
                        setSelectedActivities(filteredList.map(a => a.id));

                        console.log("Selected group: new click", clickedGroup);
                        console.log("Filtered to activities:", filteredList.length);
                    }
                }
            };

            chartInstance.current.update();
        } else {
            chartInstance.current = new Chart(chartContext, {
                type: 'bubble',
                data: chartData,
                options:
                {
                    maintainAspectRatio: false,
                    animation: { duration: 100 },
                    // Fatter invisible tap target on mobile so small bubbles aren't a pain to hit.
                    // hitRadius adds padding around the visual point for hover/touch detection only —
                    // the rendered bubble size is unchanged.
                    elements: {
                        point: {
                            hitRadius: isMobileView ? 14 : 4,
                            hoverRadius: isMobileView ? 8 : 4
                        }
                    },
                    // Keep intersect:true so the tap MUST land within a point's hit area
                    // (visual radius + hitRadius). Tapping empty space → no tooltip.
                    interaction: {
                        mode: 'nearest',
                        intersect: true,
                        axis: 'xy'
                    },
                    scales: {
                        y: {
                            grid: {
                                color: 'rgba(255, 255, 255, 0.1)',
                                lineWidth: 1,
                                zeroLineColor: 'rgba(255, 255, 255, 0.1)'
                            },
                            beginAtZero: true,
                            max: 300,
                            afterBuildTicks: function (axis) {
                                axis.max += 5;
                            },
                            title: {
                                display: !isMobileView,
                                text: 'Weight',
                            },

                            ticks: {
                                display: !isMobileView,
                                font: {
                                    size: 13
                                },
                                stepSize: 25,
                                callback: function (value) {
                                    return value % 25 === 0 ? value : '';
                                }
                            }
                        },
                        x: {
                            offset: true,
                            grid: {
                                color: function (context) {
                                    return (isCurrentMonth && context.tick.label[0] === currentDay)
                                        ? '#b4a4da'
                                        : "#636363";
                                },
                                lineWidth: function (context) {
                                    return (isCurrentMonth && context.tick.label[0] === currentDay)
                                        ? 0.35
                                        : 0.13;
                                },
                                zeroLineColor: 'rgba(255, 255, 255, 0.1)'
                            },
                            type: 'time',
                            time: {
                                unit: 'day',
                                displayFormats: {
                                    day: 'd' // Keep simple date format as we'll handle the day display in the callback
                                }
                            },
                            min: new Date(dateRange.startDate.getFullYear(), dateRange.startDate.getMonth(), 1).getTime(),
                            // Set max to last day of month
                            max: new Date(dateRange.startDate.getFullYear(), dateRange.startDate.getMonth() + 1, 0).getTime(),

                            ticks: {
                                color: '#e0e0e0',
                                autoSkip: false,
                                maxRotation: 0,
                                minRotation: 0,
                                font: {
                                    size: 12
                                },
                                color: function (context) {
                                    return context.tick.label[0] === currentDay && isCurrentMonth ? '#b4a4da' : "#636363";
                                },
                                callback: function (value, index) {
                                    const date = new Date(value);
                                    const dayNum = date.getDate();
                                    const dayOfWeek = date.toLocaleDateString('en-US', { weekday: 'short' });
                                    return [`${dayNum}`, `${dayOfWeek}`];
                                }
                            },
                        }
                    },
                    plugins: {
                        tooltip: {
                            backgroundColor: 'rgba(0, 0, 0, 0.9)',
                            titleColor: '#fff',
                            bodyColor: '#e0e0e0',

                            bodyFont: {
                                size: 14.25
                            },
                            callbacks: createTooltipCallback()
                        },

                        legend: {
                            display: hasData && !isMobileView,
                            labels: {
                                font: {
                                    size: 17,
                                },
                            },
                        }
                    }
                }
            });
        }
    };
    // Update chart for cardio mode
    // Update chart for cardio mode
    // Update chart for cardio mode
    const updateCardioChart = () => {
        console.log("Updating cardio chart with metric type:", metricType);

        const chartContext = chartRef.current?.getContext('2d');
        if (!chartContext) return;

        // Create a dataset for cardio data
        const datasets = [];
        const hasData = Object.keys(cardioWorkouts).length > 0;

        // Process cardio data for selected activities
        if (hasData) {
            selectedCardioActivities.forEach(exerciseId => {
                const exercise = cardioExercises[exerciseId];
                if (!exercise) return;

                const dataPoints = [];

                Object.keys(cardioWorkouts).forEach(dateKey => {
                    const dayWorkouts = cardioWorkouts[dateKey];
                    if (!dayWorkouts[exerciseId]) return;

                    // FIX: Process ALL sessions, not just the first one
                    const sessions = dayWorkouts[exerciseId].sessions;

                    sessions.forEach((session, sessionIndex) => {
                        if (!session) return;

                        // Create datapoint based on metric type
                        const dataPoint = {
                            x: new Date(
                                parseInt(dateKey.substring(0, 4)),    // Year
                                parseInt(dateKey.substring(4, 6)) - 1, // Month (0-based)
                                parseInt(dateKey.substring(6, 8))     // Day
                            ).getTime(),
                            // Y value depends on metric type
                            y: metricType === 'distance'
                                ? session.distance  // Use distance as Y for distance mode
                                : parsePaceString(session.speed.pace), // Use pace for speed mode
                            r: metricType === 'distance'
                                ? calculateRadiusFromSpeed(session.speed.mph) // Radius from speed in distance mode
                                : calculateRadiusFromDistance(session.distance), // Radius from distance in pace mode
                            exercise: exercise.name,
                            distance: session.distance,
                            pace: session.speed.pace,
                            mph: session.speed.mph,
                            resistance: session.resistance || '', // Include resistance if available
                            time: `${session.time.minutes}:${session.time.seconds.toString().padStart(2, '0')}`,
                            exerciseId,
                            sessionIndex: sessionIndex, // Add session index to distinguish multiple sessions
                            dateKey: dateKey
                        };

                        dataPoints.push(dataPoint);
                    });
                });

                // Add dataset for this exercise - MODIFIED TO ENSURE CORRECT STYLES
                if (dataPoints.length > 0) {
                    datasets.push({
                        label: exercise.name,
                        data: dataPoints,
                        backgroundColor: exercise.backgroundColor,
                        borderColor: exercise.borderColor,
                        pointStyle: exercise.pointStyle,
                        borderWidth: 1
                    });
                }
            });
        }

        // Create chart data
        const chartData = { datasets };

        // Create or update chart
        if (chartInstance.current) {
            // Update data
            chartInstance.current.data = chartData;

            // Hide legend and display no data message if no data
            if (!hasData) {
                chartInstance.current.options.plugins.legend.display = false;
                chartInstance.current.options.plugins.title = {
                    display: true,
                    text: 'No cardio data for this month',
                    color: '#888',
                    font: { size: 16 }
                };
            } else {
                chartInstance.current.options.plugins.legend.display = !isMobileView;
                chartInstance.current.options.plugins.title = { display: false };
            }

            // Update Y axis title based on metric type
            chartInstance.current.options.scales.y.title.text =
                metricType === 'distance' ? 'Distance (miles)' : 'Pace (min/mile)';

            // *** FIX: Correct Y-axis scaling ***
            // Set rigid min/max values and prevent auto-scaling
            if (metricType === 'distance') {
                // Distance mode: 0-14 miles
                chartInstance.current.options.scales.y.min = 0;
                chartInstance.current.options.scales.y.max = 14;
                chartInstance.current.options.scales.y.ticks.stepSize = 1;
                chartInstance.current.options.scales.y.reverse = false;
            } else {
                // Pace mode: 6:00-20:00 min/mile
                chartInstance.current.options.scales.y.min = 4;
                chartInstance.current.options.scales.y.max = 36;
                chartInstance.current.options.scales.y.ticks.stepSize = 2;
                chartInstance.current.options.scales.y.reverse = true;
            }

            // Critical fix: Disable auto-scaling completely
            chartInstance.current.options.scales.y.bounds = 'data';
            chartInstance.current.options.scales.y.grace = 0;
            delete chartInstance.current.options.scales.y.beginAtZero; // Remove this to prevent auto-adjustment
            delete chartInstance.current.options.scales.y.afterBuildTicks; // Remove this function from strength chart

            // Force Chart.js to respect our exact min/max values
            chartInstance.current.options.scales.y.ticks.precision = 0;

            // Update tick display format
            chartInstance.current.options.scales.y.ticks.callback = function (value) {
                if (metricType === 'distance') {
                    return `${value} mi`; // Add "mi" suffix to distance values
                } else {
                    // Format pace ticks as min:sec
                    return `${Math.floor(value)}:00`;
                }
            };

            // Update tooltip
            chartInstance.current.options.plugins.tooltip.callbacks = createCardioTooltipCallback();

            // Apply changes
            chartInstance.current.update({ duration: 0 }); // Force immediate update with no animation
        } else {
            // ... rest of the chart creation code remains the same ...
        }
    };

    // ----- Weight mode: line chart of Withings weigh-ins (weightLog) -----
    // Bounds chosen around lifetime extremes (189.5–231.2 lbs as of Aug 2026)
    const WEIGHT_COLOR = '#C58AF9';
    const WEIGHT_GOAL_COLOR = '#93c47d';
    const WEIGHT_Y_MIN = 165;
    const WEIGHT_Y_MAX = 235;

    // Withings writes weigh-in times as 24-hour "HH:mm"; everything shown to
    // the user reads as 12-hour AM/PM, so convert on display.
    const to12Hour = (raw) => {
        const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw).trim());
        if (!m) return raw;
        const hour24 = Number(m[1]);
        if (!Number.isFinite(hour24) || hour24 > 23) return raw;
        const suffix = hour24 < 12 ? 'AM' : 'PM';
        const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
        return `${hour12}:${m[2]} ${suffix}`;
    };

    const createWeightTooltipCallback = () => {
        return {
            title: function (items) {
                if (!items.length) return '';
                const raw = items[0].raw;
                if (!raw) return '';
                return new Date(raw.x).toLocaleDateString('en-US', {
                    weekday: 'short', month: 'short', day: 'numeric'
                });
            },
            label: function (context) {
                const raw = context.raw;
                if (!raw) return [];
                if (context.dataset.label === 'Goal') return [`Goal: ${raw.y} lbs`];
                const lines = [`${raw.lbs} lbs${raw.kg ? ` (${raw.kg} kg)` : ''}`];
                if (raw.time) lines.push(`Time: ${to12Hour(raw.time)}`);
                return lines;
            }
        };
    };

    const updateWeightChart = () => {
        const chartContext = chartRef.current?.getContext('2d');
        if (!chartContext) return;

        // Flatten weightLog/<date>/<ts> into chronological points. Points sit
        // on their day (like the other charts); multiple weigh-ins in one day
        // each get their own point.
        const dataPoints = [];
        Object.keys(weightEntries).sort().forEach(dateKey => {
            const entries = weightEntries[dateKey] || {};
            Object.keys(entries).sort().forEach(ts => {
                const e = entries[ts];
                if (!e || typeof e.lbs !== 'number') return;
                const [yy, mm, dd] = dateKey.split('-').map(n => parseInt(n, 10));
                dataPoints.push({
                    x: new Date(yy, mm - 1, dd).getTime(),
                    y: e.lbs,
                    lbs: e.lbs,
                    kg: e.kg,
                    time: e.time || '',
                    dateKey
                });
            });
        });

        const hasData = dataPoints.length > 0;

        // Dashed line across the whole month at this month's goal, if any.
        const monthStartTs = new Date(dateRange.startDate.getFullYear(), dateRange.startDate.getMonth(), 1).getTime();
        const monthEndTs = new Date(dateRange.startDate.getFullYear(), dateRange.startDate.getMonth() + 1, 0).getTime();
        const goalDatasets = monthWeightGoal != null ? [{
            label: 'Goal',
            data: [{ x: monthStartTs, y: monthWeightGoal }, { x: monthEndTs, y: monthWeightGoal }],
            borderColor: WEIGHT_GOAL_COLOR,
            borderDash: [6, 4],
            borderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 0,
            pointHitRadius: 0,
            fill: false,
            tension: 0
        }] : [];

        const chartData = {
            datasets: [...goalDatasets, {
                label: 'Weight',
                data: dataPoints,
                borderColor: WEIGHT_COLOR,
                backgroundColor: 'rgba(197, 138, 249, 0.15)',
                pointBackgroundColor: WEIGHT_COLOR,
                pointBorderColor: WEIGHT_COLOR,
                pointRadius: 3.5,
                pointHoverRadius: 5.5,
                borderWidth: 2,
                tension: 0.3,
                fill: false,
                spanGaps: true
            }]
        };

        if (chartInstance.current) {
            // Existing line chart — refresh data and no-data title
            chartInstance.current.data = chartData;
            chartInstance.current.options.plugins.title = hasData
                ? { display: false }
                : { display: true, text: 'No weight data for this month', color: '#888', font: { size: 16 } };
            chartInstance.current.options.plugins.tooltip.callbacks = createWeightTooltipCallback();
            chartInstance.current.update();
        } else {
            chartInstance.current = new Chart(chartContext, {
                type: 'line',
                data: chartData,
                options: {
                    maintainAspectRatio: false,
                    animation: { duration: 100 },
                    elements: {
                        point: {
                            hitRadius: isMobileView ? 14 : 6
                        }
                    },
                    interaction: {
                        mode: 'nearest',
                        intersect: false
                    },
                    scales: {
                        y: {
                            grid: {
                                color: 'rgba(255, 255, 255, 0.1)',
                                lineWidth: 1,
                                zeroLineColor: 'rgba(255, 255, 255, 0.1)'
                            },
                            min: WEIGHT_Y_MIN,
                            max: WEIGHT_Y_MAX,
                            title: {
                                display: !isMobileView,
                                text: 'Weight (lbs)',
                            },
                            ticks: {
                                display: !isMobileView,
                                font: {
                                    size: 13
                                },
                                // 165-min ticks land on 165/175/…, not multiples
                                // of 10 — show every generated tick as-is
                                stepSize: 10,
                                callback: function (value) {
                                    return value;
                                }
                            }
                        },
                        x: {
                            offset: true,
                            grid: {
                                color: function (context) {
                                    return (isCurrentMonth && context.tick.label[0] === currentDay)
                                        ? '#b4a4da'
                                        : "#636363";
                                },
                                lineWidth: function (context) {
                                    return (isCurrentMonth && context.tick.label[0] === currentDay)
                                        ? 0.35
                                        : 0.13;
                                },
                                zeroLineColor: 'rgba(255, 255, 255, 0.1)'
                            },
                            type: 'time',
                            time: {
                                unit: 'day',
                                displayFormats: {
                                    day: 'd'
                                }
                            },
                            min: new Date(dateRange.startDate.getFullYear(), dateRange.startDate.getMonth(), 1).getTime(),
                            max: new Date(dateRange.startDate.getFullYear(), dateRange.startDate.getMonth() + 1, 0).getTime(),
                            ticks: {
                                autoSkip: false,
                                maxRotation: 0,
                                minRotation: 0,
                                font: {
                                    size: 12
                                },
                                color: function (context) {
                                    return context.tick.label[0] === currentDay && isCurrentMonth ? '#b4a4da' : "#636363";
                                },
                                callback: function (value, index) {
                                    const date = new Date(value);
                                    const dayNum = date.getDate();
                                    const dayOfWeek = date.toLocaleDateString('en-US', { weekday: 'short' });
                                    return [`${dayNum}`, `${dayOfWeek}`];
                                }
                            },
                        }
                    },
                    plugins: {
                        tooltip: {
                            backgroundColor: 'rgba(0, 0, 0, 0.9)',
                            titleColor: '#fff',
                            bodyColor: '#e0e0e0',
                            bodyFont: {
                                size: 14.25
                            },
                            callbacks: createWeightTooltipCallback()
                        },
                        legend: {
                            display: false
                        },
                        title: hasData
                            ? { display: false }
                            : { display: true, text: 'No weight data for this month', color: '#888', font: { size: 16 } }
                    }
                }
            });
        }
    };

    // ----- Calorie mode: daily intake vs the goal in force that day -----
    const CALORIE_COLOR = '#93c47d';
    const CALORIE_OVER_COLOR = '#f44336';
    const GOAL_COLOR = '#ffad3f';

    /** The goal effective on `dateKey`: latest calorieGoals entry <= that date. */
    const goalForDate = (dateKey) => {
        const keys = Object.keys(calorieGoals).filter(k => k <= dateKey).sort();
        return keys.length ? Number(calorieGoals[keys[keys.length - 1]]) : null;
    };

    /** One total per day, with the day's goal and its individual entries. */
    const calorieDays = useMemo(() => {
        return Object.keys(calorieEntries).sort().map(dateKey => {
            const entries = calorieEntries[dateKey] || {};
            // Push keys sort chronologically, so this is logging order.
            const items = Object.keys(entries).sort()
                .map(k => entries[k])
                .filter(v => v && typeof v.kcal === 'number')
                .map(v => ({ kcal: v.kcal, time: v.time || '' }));
            return {
                dateKey,
                day: parseInt(dateKey.slice(8), 10),
                total: items.reduce((sum, it) => sum + it.kcal, 0),
                count: items.length,
                items,
                goal: goalForDate(dateKey)
            };
        }).filter(d => d.count > 0);
    }, [calorieEntries, calorieGoals]);

    const updateCalorieChart = () => {
        const chartContext = chartRef.current?.getContext('2d');
        if (!chartContext) return;

        const toPoint = (d) => {
            const [yy, mm, dd] = d.dateKey.split('-').map(n => parseInt(n, 10));
            return { x: new Date(yy, mm - 1, dd).getTime(), y: d.total, ...d };
        };
        const dataPoints = calorieDays.map(toPoint);

        // Goal line spans the whole month so it reads as a target even on days
        // with no intake logged.
        const monthStart = dateRange.startDate;
        const lastDay = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0).getDate();
        const goalPoints = [];
        for (let d = 1; d <= lastDay; d++) {
            const dateKey = `${monthStart.getFullYear()}-${String(monthStart.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            const g = goalForDate(dateKey);
            if (g != null) goalPoints.push({ x: new Date(monthStart.getFullYear(), monthStart.getMonth(), d).getTime(), y: g });
        }

        const hasData = dataPoints.length > 0;
        const maxY = Math.max(
            3000,
            ...dataPoints.map(p => p.y),
            ...goalPoints.map(p => p.y)
        );

        const chartData = {
            datasets: [
                {
                    label: 'Intake',
                    data: dataPoints,
                    borderColor: CALORIE_COLOR,
                    backgroundColor: 'rgba(147, 196, 125, 0.15)',
                    // Days over that day's goal get a red dot — the overage is
                    // visible without reading the goal line.
                    pointBackgroundColor: (ctx) => {
                        const p = ctx.raw;
                        return (p && p.goal != null && p.y > p.goal) ? CALORIE_OVER_COLOR : CALORIE_COLOR;
                    },
                    pointBorderColor: (ctx) => {
                        const p = ctx.raw;
                        return (p && p.goal != null && p.y > p.goal) ? CALORIE_OVER_COLOR : CALORIE_COLOR;
                    },
                    pointRadius: 3.5,
                    pointHoverRadius: 5.5,
                    borderWidth: 2,
                    tension: 0.3,
                    fill: false,
                    spanGaps: true
                },
                {
                    label: 'Goal',
                    data: goalPoints,
                    borderColor: GOAL_COLOR,
                    borderDash: [6, 4],
                    borderWidth: 1.5,
                    pointRadius: 0,
                    pointHoverRadius: 0,
                    tension: 0,
                    fill: false
                }
            ]
        };

        const tooltipCallbacks = {
            title: (items) => {
                if (!items.length) return '';
                const raw = items[0].raw;
                if (!raw) return '';
                return new Date(raw.x).toLocaleDateString('en-US', {
                    weekday: 'short', month: 'short', day: 'numeric'
                });
            },
            label: (context) => {
                const raw = context.raw;
                if (!raw) return [];
                if (context.dataset.label === 'Goal') return [`Goal: ${raw.y}`];
                // Total first, then every entry logged that day.
                const lines = [`${raw.y} kcal total`];
                if (raw.goal != null) {
                    const diff = raw.y - raw.goal;
                    lines.push(diff > 0
                        ? `${diff} over goal of ${raw.goal}`
                        : `${Math.abs(diff)} left of ${raw.goal}`);
                }
                if (raw.items && raw.items.length) {
                    lines.push(`${raw.count} ${raw.count === 1 ? 'entry' : 'entries'}:`);
                    raw.items.forEach(it => {
                        const when = to12Hour(it.time);
                        lines.push(when ? `   ${it.kcal}  ·  ${when}` : `   ${it.kcal}`);
                    });
                }
                return lines;
            }
        };

        if (chartInstance.current) {
            chartInstance.current.data = chartData;
            chartInstance.current.options.scales.y.min = 0;
            chartInstance.current.options.scales.y.max = Math.ceil(maxY / 500) * 500;
            chartInstance.current.options.scales.y.title = { display: !isMobileView, text: 'Calories (kcal)' };
            chartInstance.current.options.plugins.legend = { display: true, labels: { color: '#ddd', boxWidth: 12 } };
            chartInstance.current.options.plugins.title = hasData
                ? { display: false }
                : { display: true, text: 'No calories logged this month', color: '#888', font: { size: 16 } };
            chartInstance.current.options.plugins.tooltip.callbacks = tooltipCallbacks;
            chartInstance.current.update();
        } else {
            chartInstance.current = new Chart(chartContext, {
                type: 'line',
                data: chartData,
                options: {
                    maintainAspectRatio: false,
                    animation: { duration: 100 },
                    elements: { point: { hitRadius: isMobileView ? 14 : 6 } },
                    interaction: { mode: 'nearest', intersect: false },
                    scales: {
                        y: {
                            grid: {
                                color: 'rgba(255, 255, 255, 0.1)',
                                lineWidth: 1,
                                zeroLineColor: 'rgba(255, 255, 255, 0.1)'
                            },
                            min: 0,
                            max: Math.ceil(maxY / 500) * 500,
                            title: { display: !isMobileView, text: 'Calories (kcal)' },
                            ticks: {
                                display: !isMobileView,
                                font: { size: 13 },
                                stepSize: 500
                            }
                        },
                        x: {
                            offset: true,
                            grid: {
                                color: (context) =>
                                    (isCurrentMonth && context.tick.label[0] === currentDay) ? '#b4a4da' : '#636363',
                                lineWidth: (context) =>
                                    (isCurrentMonth && context.tick.label[0] === currentDay) ? 0.35 : 0.13,
                                zeroLineColor: 'rgba(255, 255, 255, 0.1)'
                            },
                            type: 'time',
                            time: { unit: 'day', displayFormats: { day: 'd' } },
                            min: new Date(dateRange.startDate.getFullYear(), dateRange.startDate.getMonth(), 1).getTime(),
                            max: new Date(dateRange.startDate.getFullYear(), dateRange.startDate.getMonth() + 1, 0).getTime(),
                            ticks: {
                                autoSkip: false,
                                maxRotation: 0,
                                minRotation: 0,
                                font: { size: 12 },
                                color: (context) =>
                                    context.tick.label[0] === currentDay && isCurrentMonth ? '#b4a4da' : '#636363',
                                callback: function (value) {
                                    const date = new Date(value);
                                    return [`${date.getDate()}`, `${date.toLocaleDateString('en-US', { weekday: 'short' })}`];
                                }
                            }
                        }
                    },
                    plugins: {
                        tooltip: {
                            backgroundColor: 'rgba(0, 0, 0, 0.9)',
                            titleColor: '#fff',
                            bodyColor: '#e0e0e0',
                            bodyFont: { size: 14.25 },
                            callbacks: tooltipCallbacks
                        },
                        legend: { display: true, labels: { color: '#ddd', boxWidth: 12 } },
                        title: hasData
                            ? { display: false }
                            : { display: true, text: 'No calories logged this month', color: '#888', font: { size: 16 } }
                    }
                }
            });
        }
    };

    // Month summary for calorie mode — mirrors the weight panel's shape.
    const calorieSummary = useMemo(() => {
        if (calorieDays.length === 0) return null;
        const totals = calorieDays.map(d => d.total);
        const sum = totals.reduce((a, b) => a + b, 0);
        const avg = sum / totals.length;
        const withGoal = calorieDays.filter(d => d.goal != null);
        const over = withGoal.filter(d => d.total > d.goal).length;
        const under = withGoal.length - over;
        // Net vs goal across logged days: negative means a deficit overall.
        const net = withGoal.reduce((a, d) => a + (d.total - d.goal), 0);

        const monthStart = dateRange.startDate;
        const lastDay = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0).getDate();
        const weeks = [];
        for (let w = 0; w < 5; w++) {
            const lo = w * 7 + 1;
            if (lo > lastDay) break;
            const hi = w === 4 ? lastDay : Math.min(w * 7 + 7, lastDay);
            const inWeek = calorieDays.filter(d => d.day >= lo && d.day <= hi);
            weeks.push({
                label: `${lo}–${hi}`,
                avg: inWeek.length ? inWeek.reduce((a, d) => a + d.total, 0) / inWeek.length : null,
                n: inWeek.length
            });
        }

        return {
            daysLogged: calorieDays.length,
            avg: avg.toFixed(0),
            total: sum,
            highest: Math.max(...totals),
            lowest: Math.min(...totals),
            over,
            under,
            net,
            weeks
        };
    }, [calorieDays, dateRange]);

    // Current goal + save handler for the right-side editor.
    const todayKey = useMemo(() => {
        const n = new Date();
        return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
    }, []);
    const currentGoal = goalForDate(todayKey);

    const saveGoal = async () => {
        const n = Number(goalDraft);
        if (!Number.isInteger(n) || n <= 0 || n > 20000) {
            setGoalStatus({ ok: false, text: 'Enter a whole number 1–20000' });
            return;
        }
        try {
            // Written effective-from today, so earlier days keep their old goal.
            await dbSet(ref(database, `calorieGoals/${todayKey}`), n);
            setGoalStatus({ ok: true, text: `Goal set to ${n}` });
            setGoalDraft('');
        } catch (e) {
            setGoalStatus({ ok: false, text: 'Save failed — not signed in' });
        }
    };

    // ----- Monthly weight goal -----
    const selectedMonthKey = `${dateRange.startDate.getFullYear()}-${String(dateRange.startDate.getMonth() + 1).padStart(2, '0')}`;
    const monthWeightGoal = weightGoals[selectedMonthKey] != null ? Number(weightGoals[selectedMonthKey]) : null;

    // Start / latest weigh-in of the selected month, and what's left to the goal.
    const weightGoalStatus2 = useMemo(() => {
        const pts = [];
        Object.keys(stripWeights).sort().forEach(d => {
            Object.keys(stripWeights[d] || {}).sort().forEach(ts => {
                const e = stripWeights[d][ts];
                if (e && typeof e.lbs === 'number') pts.push(e.lbs);
            });
        });
        const start = pts.length ? pts[0] : null;
        const latest = pts.length ? pts[pts.length - 1] : null;
        const now = new Date();
        const isCurrent = now.getFullYear() === dateRange.startDate.getFullYear() && now.getMonth() === dateRange.startDate.getMonth();
        const lastDay = new Date(dateRange.startDate.getFullYear(), dateRange.startDate.getMonth() + 1, 0).getDate();
        const daysLeft = isCurrent ? lastDay - now.getDate() : 0;
        const toGo = (monthWeightGoal != null && latest != null) ? latest - monthWeightGoal : null;
        return {
            start, latest, isCurrent, toGo,
            reached: toGo != null && toGo <= 0,
            perWeek: (toGo != null && toGo > 0 && daysLeft > 0) ? toGo / (daysLeft / 7) : null,
        };
    }, [stripWeights, monthWeightGoal, dateRange]);

    const saveWeightGoal = async () => {
        const n = Math.round(Number(weightGoalDraft) * 10) / 10;
        if (!(n >= 80 && n <= 400)) {
            setWeightGoalStatus({ ok: false, text: 'Enter a weight between 80 and 400' });
            return;
        }
        try {
            await dbSet(ref(database, `weightGoals/${selectedMonthKey}`), n);
            setWeightGoalStatus({ ok: true, text: `Goal set to ${n} lbs` });
            setWeightGoalDraft('');
            setStripEditing(false);
        } catch (e) {
            setWeightGoalStatus({ ok: false, text: 'Save failed — not signed in' });
        }
    };
    const clearWeightGoal = async () => {
        try {
            await dbSet(ref(database, `weightGoals/${selectedMonthKey}`), null);
            setWeightGoalStatus({ ok: true, text: 'Goal removed' });
            setStripEditing(false);
        } catch (e) {
            setWeightGoalStatus({ ok: false, text: 'Save failed — not signed in' });
        }
    };
    useEffect(() => { setWeightGoalStatus(null); setWeightGoalDraft(''); setStripEditing(false); }, [selectedMonthKey]);

    // Month summary + weekly trend + trajectory, shown in the right panel
    // while in weight mode.
    const weightSummary = useMemo(() => {
        // All weigh-ins chronologically, plus one average per day so a
        // double weigh-in doesn't skew trend math.
        const vals = [];
        const days = []; // { day (1-31), avg }
        Object.keys(weightEntries).sort().forEach(dateKey => {
            const entries = weightEntries[dateKey] || {};
            const dayVals = [];
            Object.keys(entries).sort().forEach(ts => {
                const e = entries[ts];
                if (e && typeof e.lbs === 'number') {
                    vals.push(e.lbs);
                    dayVals.push(e.lbs);
                }
            });
            if (dayVals.length) {
                days.push({
                    day: parseInt(dateKey.slice(8), 10),
                    avg: dayVals.reduce((a, b) => a + b, 0) / dayVals.length
                });
            }
        });
        if (vals.length === 0) return null;

        const monthStart = dateRange.startDate;
        const lastDay = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0).getDate();
        const now = new Date();
        const isCurrent =
            now.getFullYear() === monthStart.getFullYear() &&
            now.getMonth() === monthStart.getMonth();

        // Calendar weeks of the month: 1–7, 8–14, 15–21, 22–28, 29–end.
        // Delta compares to the previous week that had data.
        const weeks = [];
        let prevAvg = null;
        for (let w = 0; w < 5; w++) {
            const lo = w * 7 + 1;
            if (lo > lastDay) break;
            const hi = w === 4 ? lastDay : Math.min(w * 7 + 7, lastDay);
            const inWeek = days.filter(d => d.day >= lo && d.day <= hi);
            const avg = inWeek.length
                ? inWeek.reduce((a, d) => a + d.avg, 0) / inWeek.length
                : null;
            weeks.push({
                label: `${lo}–${hi}`,
                avg,
                n: inWeek.length,
                delta: (avg != null && prevAvg != null) ? avg - prevAvg : null
            });
            if (avg != null) prevAvg = avg;
        }

        // Least-squares fit over daily averages -> lbs/week rate and a
        // projected end-of-month weight (projection only meaningful while
        // the month is still in progress).
        let rate = null;
        let projected = null;
        if (days.length >= 2) {
            const n = days.length;
            const sx = days.reduce((a, d) => a + d.day, 0);
            const sy = days.reduce((a, d) => a + d.avg, 0);
            const sxx = days.reduce((a, d) => a + d.day * d.day, 0);
            const sxy = days.reduce((a, d) => a + d.day * d.avg, 0);
            const denom = n * sxx - sx * sx;
            if (denom !== 0) {
                const slope = (n * sxy - sx * sy) / denom;
                const intercept = (sy - slope * sx) / n;
                rate = slope * 7;
                const p = intercept + slope * lastDay;
                // Two clustered early points can produce a wild line — only
                // show projections that are physically plausible.
                if (p >= 120 && p <= 350) projected = p;
            }
        }

        return {
            count: vals.length,
            avg: (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1),
            min: Math.min(...vals).toFixed(1),
            max: Math.max(...vals).toFixed(1),
            change: (vals[vals.length - 1] - vals[0]).toFixed(1),
            weeks,
            rate,
            projected: isCurrent ? projected : null,
            isCurrent,
            monthEndLabel: monthStart.toLocaleString('default', { month: 'short' }) + ' ' + lastDay
        };
    }, [weightEntries, dateRange]);

    // Helper function to parse pace string (e.g., "8:30") to decimal value
    const parsePaceString = (paceString) => {
        if (!paceString) return 0;
        const [minutes, seconds] = paceString.split(':').map(num => parseInt(num, 10));
        return minutes + (seconds / 60);
    };

    // Calculate radius based on mph for distance mode
    const calculateRadiusFromSpeed = (mph) => {
        if (!mph) return 1;
        // Faster = bigger bubble
        return Math.min(20, Math.max(2.5 + mph / 2.5));
    };

    // Calculate radius based on distance for pace mode
    const calculateRadiusFromDistance = (distance) => {
        if (!distance) return 1;
        // Longer distance = bigger bubble
        return Math.min(20, Math.max(2 + distance / 2));
    };

    // Create tooltip callback for cardio mode
    const createCardioTooltipCallback = () => {
        return {
            label: function (context) {
                const raw = context.raw;
                if (!raw) return [];

                const tooltipLines = [
                    raw.exercise,
                    `Distance: ${raw.distance} miles`,
                    `Pace: ${raw.pace} min/mile${raw.mph ? ` (${raw.mph} mph)` : ''}`,
                    `Time: ${raw.time}`,
                ];

                // Only add resistance line if it exists
                if (raw.resistance) {
                    tooltipLines.push(`Resistance: ${raw.resistance}`);
                }

                if (VO2_ACTIVITIES.has(raw.exerciseId)) {
                    const vo2 = vo2ForDay(raw.dateKey);
                    if (vo2) {
                        const when = new Date(vo2.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                        tooltipLines.push(vo2.sameDay
                            ? `VO2 max: ${vo2.value.toFixed(2)} (watch, this day)`
                            : `VO2 max: ~${vo2.value.toFixed(2)} (watch, ${when})`);
                    }
                }

                return tooltipLines;
            }
        };
    };

    const createTooltipCallback = () => {
        return {
            label: function (context) {
                const raw = context.raw;
                if (!raw) return [];

                // Check if this is the "Hangs" exercise
                const isHangs = raw.workout === "Hangs";

                // Build tooltip content that shows combined sets
                const lines = [raw.workout];

                // Add weight line (only if weight > 0 for Hangs, or always for other exercises)
                if (!isHangs || raw.weight > 0) {
                    lines.push(`Weight: ${raw.weight}lbs`);
                }

                if (isHangs) {
                    // For Hangs: show time instead of reps
                    // Convert total reps (seconds) to minutes and seconds
                    const totalSeconds = raw.totalReps;
                    const minutes = Math.floor(totalSeconds / 60);
                    const seconds = totalSeconds % 60;
                    const totalTimeStr = minutes > 0 
                        ? `${minutes}m ${seconds}s` 
                        : `${seconds}s`;

                    lines.push(`Total Time: ${totalTimeStr}`);
                    
                    // Format individual reps as time (e.g., "30s, 40s")
                    const timeValues = raw.reps.map(rep => `${rep}s`).join(', ');
                    lines.push(`Time: ${timeValues}`);
                } else {
                    // For other exercises: show reps normally
                    lines.push(`Total Reps: ${raw.totalReps}`);
                    lines.push(`Reps: ${raw.reps.join(', ')}`);
                }

                if (raw.notes) {
                    lines.push(`Notes: ${raw.notes}`);
                }

                return lines;
            }
        };
    };

    const calculateRadius = (reps, weight, isCalisthenics) => {
        console.log("calculateRadius", reps, weight, isCalisthenics);
        if (isCalisthenics) {
            // For calisthenics, use weight to determine bubble size
            // Since calisthenics often has weight=0, we can use reps as fallback
            const area = weight > 0 ? weight : 1;
            return Math.sqrt(area / Math.PI) * 1.5 + 2.35;
        } else {
            // For weighted exercises, use reps to determine bubble size
            const area = reps;
            return Math.sqrt(area / Math.PI) * 1.5 + 0.75;
        }
    };

    // Handle date range change
    const handleDateChange = (field, event) => {
        const value = event.target.value;
        setDateRange(prev => ({
            ...prev,
            [field]: value ? new Date(value) : null
        }));
    };

    return (
        <>
            {/* Mobile Top Bar — hidden on desktop via CSS */}
            <div className="mobile-top-bar">
                <button
                    className="hamburger-button"
                    aria-label="Open date menu"
                    onClick={() => { setIsDateDrawerOpen(true); setIsFilterDrawerOpen(false); setIsMonthDropdownOpen(false); }}
                >
                    <span className="hamburger-icon">
                        <span></span>
                        <span></span>
                        <span></span>
                    </span>
                </button>
                <button
                    className="mobile-top-bar-title"
                    aria-label="Pick a month"
                    aria-expanded={isMonthDropdownOpen}
                    onClick={() => {
                        setIsMonthDropdownOpen(prev => !prev);
                        setIsDateDrawerOpen(false);
                        setIsFilterDrawerOpen(false);
                    }}
                >
                    <span>
                        {dateRange.startDate.toLocaleString('default', { month: 'long' })} {dateRange.startDate.getFullYear()}
                    </span>
                    <span className={`title-caret ${isMonthDropdownOpen ? 'open' : ''}`}>▾</span>
                </button>
                <button
                    className="mobile-filter-button"
                    aria-label="Open filters"
                    onClick={() => { setIsFilterDrawerOpen(true); setIsDateDrawerOpen(false); setIsMonthDropdownOpen(false); }}
                >
                    <svg className="filter-icon" viewBox="0 0 24 24">
                        <path d="M3 5h18M6 12h12M10 19h4" />
                    </svg>
                </button>
            </div>

            {/* Month dropdown — appears under the top bar when the title is tapped */}
            {isMonthDropdownOpen && (
                <div className="month-dropdown" role="listbox">
                    {monthDropdownOptions.map(({ year, month }) => {
                        const isActive =
                            year === dateRange.startDate.getFullYear() &&
                            month === dateRange.startDate.getMonth();
                        const monthName = new Date(2000, month, 1).toLocaleString('default', { month: 'short' });
                        return (
                            <div
                                key={`${year}-${month}`}
                                className={`month-dropdown-item ${isActive ? 'active' : ''}`}
                                role="option"
                                aria-selected={isActive}
                                onClick={() => {
                                    const startDate = new Date(year, month, 1);
                                    const endDate = new Date(year, month + 1, 0);
                                    setDateRange({ startDate, endDate });
                                    setIsMonthDropdownOpen(false);
                                }}
                            >
                                {monthName} {year}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Backdrop for drawers (mobile only — visible only when a drawer is open) */}
            <div
                className={`mobile-backdrop ${(isDateDrawerOpen || isFilterDrawerOpen || isMonthDropdownOpen) ? 'visible' : ''}`}
                onClick={closeAllDrawers}
            />

            <div className="workout-root" style={{ display: 'flex', flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'flex-start', width: '100%', height: '100%' }}>
            {/* Left: Date Sidebar */}
            <DateSidebar
                dateRange={dateRange}
                setDateRange={setDateRange}
                isOpen={isDateDrawerOpen}
                onClose={closeAllDrawers}
                page={page}
                setPage={setPage}
            />

            {page === 'stats' ? (
                <Stats exercises={exercises} cardioExercises={cardioExercises} />
            ) : page === 'body' ? (
                <BodyStatsView database={database} canWrite={canWriteGoal} />
            ) : page === 'running' ? (
                <RunningView database={database} />
            ) : page === 'measurements' ? (
                <MeasurementsView database={database} />
            ) : (
            <>
            <div className="mobile-controls-row">
            {/* Mode Toggle Button */}
            <button
                className="mode-toggle-button"
                onClick={() => {
                    // strength <-> cardio; from weight mode, return to
                    // whichever of the two was active before
                    const target = mode === 'strength' ? 'cardio'
                        : mode === 'cardio' ? 'strength'
                        : lastNonWeightMode.current;
                    setMode(target);
                    if (chartInstance.current) chartInstance.current.options.scales.y.reverse = false;
                }}
            >
                {mode === 'strength' ? 'Cardio'
                    : mode === 'cardio' ? 'Strength'
                    : modeLabel[lastNonWeightMode.current]}
            </button>
            {/* Metric Toggle - only visible in cardio mode */}
            {mode === 'cardio' && (
                <div className="metric-toggle">
                    <button
                        className={`metric-toggle-button ${metricType === 'distance' ? 'active' : ''}`}
                        onClick={() => setMetricType('distance')}
                    >
                        Distance
                    </button>
                    <button
                        className={`metric-toggle-button ${metricType === 'speed' ? 'active' : ''}`}
                        onClick={() => setMetricType('speed')}
                    >
                        Pace
                    </button>
                </div>
            )}
            {/* Mobile compact legend — colored dots, only in strength mode */}
            {mode === 'strength' && (
                <div className="mobile-legend" role="group" aria-label="Filter by muscle group">
                    {Object.entries(muscleGroups)
                        .sort(([, a], [, b]) => a.order - b.order)
                        .map(([name, info]) => {
                            const isActive = selectedGroups.includes(name);
                            return (
                                <button
                                    key={name}
                                    type="button"
                                    className={`mobile-legend-dot ${isActive ? 'active' : 'inactive'}`}
                                    style={{ backgroundColor: isActive ? info.color : 'transparent', borderColor: info.color }}
                                    onClick={() => handleMobileLegendClick(name)}
                                    title={name}
                                    aria-label={name}
                                    aria-pressed={isActive}
                                />
                            );
                        })}
                </div>
            )}
            {/* Weight mode — its own dedicated button on the right, separate
                from the strength/cardio pair (mobile placement; the desktop
                twin lives in the chart column, same show/hide pattern as the
                mobile legend) */}
            <div className="side-mode-buttons side-mode-buttons-mobile">
                <button
                    className={`weight-mode-button weight-mode-button-mobile ${mode === 'weight' ? 'active' : ''}`}
                    onClick={() => toggleSideMode('weight')}
                >
                    Weight
                </button>
                <button
                    className={`weight-mode-button weight-mode-button-mobile calorie-mode-button ${mode === 'calories' ? 'active' : ''}`}
                    onClick={() => toggleSideMode('calories')}
                >
                    Calories
                </button>
            </div>
            </div>

            <div className="chart-and-title" style={{ display: 'flex', flexDirection: 'column' }}>
                <div className="side-mode-buttons side-mode-buttons-desktop">
                    <button
                        className={`weight-mode-button weight-mode-button-desktop ${mode === 'weight' ? 'active' : ''}`}
                        onClick={() => toggleSideMode('weight')}
                    >
                        Weight
                    </button>
                    <button
                        className={`weight-mode-button weight-mode-button-desktop calorie-mode-button ${mode === 'calories' ? 'active' : ''}`}
                        onClick={() => toggleSideMode('calories')}
                    >
                        Calories
                    </button>
                </div>
                {/* Title Area for Month and Year (desktop only) */}
                <div className="month-year-title" style={{
                    marginBottom: '8px',
                    borderRadius: '6px 6px 0 0'
                }}>
                    <h2 style={{
                        paddingTop: '2vh',
                        margin: 0,
                        color: '#C58AF9',
                        fontWeight: 'bold',
                        fontSize: '36px'
                    }}>
                        {dateRange.startDate.toLocaleString('default', { month: 'long' })} {dateRange.startDate.getFullYear()}
                    </h2>
                </div>

                {/* Goal strip — same on every tab */}
                <div className="goal-strip">
                    {!canWriteGoal && (
                        <button
                            className="goal-strip-item goal-strip-signin"
                            onClick={() => signInWithPopup(getAuth(), new GoogleAuthProvider()).catch(() => {})}
                            title="Your data is private - sign in with your Google account to see it"
                        >
                            Sign in with Google
                        </button>
                    )}
                    {stripEditing ? (
                        <span className="goal-strip-item goal-strip-editing">
                            <span className="goal-strip-label">{dateRange.startDate.toLocaleString('default', { month: 'short' })} weight goal</span>
                            <input
                                type="number" min="80" max="400" step="0.1" autoFocus
                                placeholder={monthWeightGoal != null ? String(monthWeightGoal) : 'lbs'}
                                value={weightGoalDraft}
                                onChange={(e) => { setWeightGoalDraft(e.target.value); setWeightGoalStatus(null); }}
                                onKeyDown={(e) => { if (e.key === 'Enter') saveWeightGoal(); if (e.key === 'Escape') setStripEditing(false); }}
                            />
                            <button onClick={saveWeightGoal} disabled={!weightGoalDraft}>Set</button>
                            {monthWeightGoal != null && <button onClick={clearWeightGoal} title="Remove this month's goal">Remove</button>}
                            <button onClick={() => setStripEditing(false)} title="Cancel">✕</button>
                            {weightGoalStatus && !weightGoalStatus.ok && <span className="goal-strip-err">{weightGoalStatus.text}</span>}
                        </span>
                    ) : monthWeightGoal != null ? (
                        <span className="goal-strip-item" onClick={() => canWriteGoal && setStripEditing(true)} title="Click to change this month's goal">
                            <span className="goal-strip-label">Weight goal</span>
                            {weightGoalStatus2.latest != null ? weightGoalStatus2.latest.toFixed(1) : '—'}
                            {' → '}<b>{monthWeightGoal.toFixed(1)}</b> lbs
                            {weightGoalStatus2.reached ? (
                                <span className="goal-strip-good"> · reached</span>
                            ) : weightGoalStatus2.toGo != null && (
                                <span className="goal-strip-dim">
                                    {' · '}{weightGoalStatus2.toGo.toFixed(1)} to go
                                    {weightGoalStatus2.perWeek != null && ` · ${weightGoalStatus2.perWeek.toFixed(1)}/wk needed`}
                                </span>
                            )}
                        </span>
                    ) : (
                        <span className="goal-strip-item goal-strip-dim" onClick={() => canWriteGoal && setStripEditing(true)} title="Click to set a goal for this month">
                            + Weight goal for {dateRange.startDate.toLocaleString('default', { month: 'long' })}
                        </span>
                    )}
                    {weightGoalStatus2.isCurrent && (
                        <span className="goal-strip-item" onClick={() => mode !== 'calories' && toggleSideMode('calories')}>
                            <span className="goal-strip-label">Today</span>
                            <span style={{ color: currentGoal != null && todayCalories > currentGoal ? '#f44336' : undefined }}>
                                {(todayCalories || 0).toLocaleString()}
                            </span>
                            {currentGoal != null && <> / {currentGoal.toLocaleString()}</>} kcal
                        </span>
                    )}
                </div>

                {/* Chart Container — on mobile this becomes a flex row with a locked y-axis on the left and a horizontally scrollable wide chart on the right */}
                <div className="chart-container">
                    <div className="y-axis-only" aria-hidden="true">
                        {yAxisLabels.map((t, i) => (
                            <div
                                key={`${t.value}-${i}`}
                                className="y-axis-tick"
                                style={{ top: `${t.pixel}px` }}
                            >
                                {t.label}
                            </div>
                        ))}
                    </div>
                    <div className="chart-scroll">
                        <div className="chart-canvas-wide">
                            <canvas ref={chartRef}></canvas>
                        </div>
                    </div>
                </div>
            </div>

            {/* Right: Filters Container */}
            <div className={`filters-container ${isFilterDrawerOpen ? 'drawer-open' : ''}`}>
                {/* Search input above the scrollable area (not needed in weight mode) */}
                {!isSideMode(mode) && (
                <div className="search-container">
                    <input
                        type="text"
                        placeholder="Search exercises..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="search-input"
                    />
                    {searchTerm && (
                        <button
                            className="clear-search"
                            onClick={() => setSearchTerm('')}
                        >
                            ×
                        </button>
                    )}
                </div>
                )}

                {/* Scrollable area for activities */}
                {/* Scrollable area for activities */}
                <div className="filters-panel">
                    {mode === 'calories' ? (
                        <>
                        {/* Goal editor sits at the top of the right rail */}
                        <div className="weight-summary calorie-goal-card">
                            <div className="weight-summary-title">Calorie Goal</div>
                            <div className="calorie-goal-current">
                                {currentGoal != null ? currentGoal : '—'}
                                <span className="calorie-goal-unit">kcal / day</span>
                            </div>
                            <div className="calorie-goal-edit">
                                <input
                                    type="number"
                                    min="1"
                                    max="20000"
                                    step="1"
                                    placeholder="New goal"
                                    value={goalDraft}
                                    onChange={(e) => { setGoalDraft(e.target.value); setGoalStatus(null); }}
                                    onKeyDown={(e) => { if (e.key === 'Enter') saveGoal(); }}
                                    disabled={!canWriteGoal}
                                />
                                <button onClick={saveGoal} disabled={!canWriteGoal || !goalDraft}>Set</button>
                            </div>
                            {goalStatus && (
                                <div className={`calorie-goal-status ${goalStatus.ok ? 'ok' : 'err'}`}>
                                    {goalStatus.text}
                                </div>
                            )}
                            {!canWriteGoal && (
                                <div className="calorie-goal-status">
                                    Read-only here — open from the widget to edit
                                </div>
                            )}
                            <div className="calorie-goal-note">
                                Applies from today onward; past days keep their goal.
                            </div>
                        </div>
                        {calorieSummary ? (
                            <>
                            <div className="weight-summary">
                                <div className="weight-summary-title">Month Summary</div>
                                <div className="weight-summary-row">
                                    <span>Days logged</span><span>{calorieSummary.daysLogged}</span>
                                </div>
                                <div className="weight-summary-row">
                                    <span>Average</span><span>{calorieSummary.avg} kcal</span>
                                </div>
                                <div className="weight-summary-row">
                                    <span>Lowest</span><span>{calorieSummary.lowest} kcal</span>
                                </div>
                                <div className="weight-summary-row">
                                    <span>Highest</span><span>{calorieSummary.highest} kcal</span>
                                </div>
                                <div className="weight-summary-row">
                                    <span>Under / over</span>
                                    <span>
                                        <span style={{ color: '#93c47d' }}>{calorieSummary.under}</span>
                                        {' / '}
                                        <span style={{ color: '#f44336' }}>{calorieSummary.over}</span>
                                    </span>
                                </div>
                                <div className="weight-summary-row">
                                    <span>Net vs goal</span>
                                    <span style={{ color: calorieSummary.net <= 0 ? '#93c47d' : '#f44336' }}>
                                        {calorieSummary.net > 0 ? '+' : ''}{calorieSummary.net} kcal
                                    </span>
                                </div>
                            </div>
                            <div className="weight-summary">
                                <div className="weight-summary-title">Weekly Average</div>
                                {calorieSummary.weeks.map((wk, i) => (
                                    <div className="weight-summary-row" key={i}>
                                        <span>{wk.label}</span>
                                        <span>{wk.avg != null ? wk.avg.toFixed(0) : '—'}</span>
                                    </div>
                                ))}
                            </div>
                            </>
                        ) : (
                            <div className="no-results">No calories logged this month</div>
                        )}
                        </>
                    ) : mode === 'weight' ? (
                        <>
                        <div className="weight-summary calorie-goal-card">
                            <div className="weight-summary-title">
                                {dateRange.startDate.toLocaleString('default', { month: 'long' })} Weight Goal
                            </div>
                            <div className="calorie-goal-current" style={{ color: WEIGHT_GOAL_COLOR }}>
                                {monthWeightGoal != null ? monthWeightGoal.toFixed(1) : '—'}
                                <span className="calorie-goal-unit">lbs</span>
                            </div>
                            <div className="calorie-goal-edit">
                                <input
                                    type="number"
                                    min="80"
                                    max="400"
                                    step="0.1"
                                    placeholder={monthWeightGoal != null ? 'Change' : 'Set goal'}
                                    value={weightGoalDraft}
                                    onChange={(e) => { setWeightGoalDraft(e.target.value); setWeightGoalStatus(null); }}
                                    onKeyDown={(e) => { if (e.key === 'Enter') saveWeightGoal(); }}
                                    disabled={!canWriteGoal}
                                />
                                <button onClick={saveWeightGoal} disabled={!canWriteGoal || !weightGoalDraft}>Set</button>
                                {monthWeightGoal != null && (
                                    <button onClick={clearWeightGoal} disabled={!canWriteGoal} title="Remove this month's goal">✕</button>
                                )}
                            </div>
                            {weightGoalStatus && (
                                <div className={`calorie-goal-status ${weightGoalStatus.ok ? 'ok' : 'err'}`}>
                                    {weightGoalStatus.text}
                                </div>
                            )}
                            {!canWriteGoal && (
                                <div className="calorie-goal-status">
                                    Read-only here — open from the widget to edit
                                </div>
                            )}
                            {monthWeightGoal != null && weightGoalStatus2.latest != null && (
                                <>
                                <div className="weight-summary-row">
                                    <span>Month start</span><span>{weightGoalStatus2.start.toFixed(1)}</span>
                                </div>
                                <div className="weight-summary-row">
                                    <span>Latest</span><span>{weightGoalStatus2.latest.toFixed(1)}</span>
                                </div>
                                <div className="weight-summary-row">
                                    <span>To go</span>
                                    <span style={{ color: weightGoalStatus2.reached ? '#93c47d' : undefined }}>
                                        {weightGoalStatus2.reached ? 'Reached' : `${weightGoalStatus2.toGo.toFixed(1)} lbs`}
                                    </span>
                                </div>
                                {weightSummary && weightSummary.projected != null && (
                                    <div className="weight-summary-row">
                                        <span>Projected</span>
                                        <span style={{ color: weightSummary.projected <= monthWeightGoal ? '#93c47d' : '#f6b26b' }}>
                                            {weightSummary.projected.toFixed(1)}
                                            {weightSummary.projected > monthWeightGoal && ` (misses by ${(weightSummary.projected - monthWeightGoal).toFixed(1)})`}
                                        </span>
                                    </div>
                                )}
                                </>
                            )}
                            <div className="calorie-goal-note">
                                Optional, one per month. No goal = no line.
                            </div>
                        </div>
                        {weightSummary ? (
                            <>
                            <div className="weight-summary">
                                <div className="weight-summary-title">Month Summary</div>
                                <div className="weight-summary-row">
                                    <span>Weigh-ins</span><span>{weightSummary.count}</span>
                                </div>
                                <div className="weight-summary-row">
                                    <span>Average</span><span>{weightSummary.avg} lbs</span>
                                </div>
                                <div className="weight-summary-row">
                                    <span>Lowest</span><span>{weightSummary.min} lbs</span>
                                </div>
                                <div className="weight-summary-row">
                                    <span>Highest</span><span>{weightSummary.max} lbs</span>
                                </div>
                                <div className="weight-summary-row">
                                    <span>Change</span>
                                    <span style={{ color: parseFloat(weightSummary.change) <= 0 ? '#93c47d' : '#f44336' }}>
                                        {parseFloat(weightSummary.change) > 0 ? '+' : ''}{weightSummary.change} lbs
                                    </span>
                                </div>
                                {weightSummary.rate != null && (
                                    <div className="weight-summary-row">
                                        <span>Rate</span>
                                        <span style={{ color: weightSummary.rate <= 0 ? '#93c47d' : '#f44336' }}>
                                            {weightSummary.rate > 0 ? '+' : ''}{weightSummary.rate.toFixed(1)} lbs/wk
                                        </span>
                                    </div>
                                )}
                                {weightSummary.projected != null && (
                                    <div className="weight-summary-row">
                                        <span>Proj. {weightSummary.monthEndLabel}</span>
                                        <span style={{ color: WEIGHT_COLOR }}>{weightSummary.projected.toFixed(1)} lbs</span>
                                    </div>
                                )}
                            </div>
                            <div className="weight-summary">
                                <div className="weight-summary-title">Weekly Trend</div>
                                {weightSummary.weeks.map((wk, i) => (
                                    <div className="weight-summary-row" key={i}>
                                        <span>{wk.label}</span>
                                        <span>
                                            {wk.avg != null ? `${wk.avg.toFixed(1)}` : '—'}
                                            {wk.delta != null && (
                                                <span
                                                    className="weight-week-delta"
                                                    style={{ color: wk.delta <= 0 ? '#93c47d' : '#f44336' }}
                                                >
                                                    {wk.delta <= 0 ? '▼' : '▲'}{Math.abs(wk.delta).toFixed(1)}
                                                </span>
                                            )}
                                        </span>
                                    </div>
                                ))}
                            </div>
                            </>
                        ) : (
                            <div className="no-results">No weight data this month</div>
                        )}
                        </>
                    ) : mode === 'strength' ? (
                        // Strength mode activities
                        displayedActivities.map(activity => {
                            const exercise = exercises[activity.id];
                            const iconPath = exercise ? getExerciseIconPath(exercise) : null;

                            return (
                                <div key={activity.id} className="activity-filter">
                                    <div className="checkbox-container">
                                        <input
                                            type="checkbox"
                                            id={`checkbox-${activity.id}`}
                                            checked={activity.selected}
                                            onChange={() => handleActivityToggle(activity.id)}
                                            className="checkbox"
                                        />
                                        {iconPath && (
                                            <img
                                                style={{ paddingLeft: '4px' }}
                                                src={iconPath}
                                                alt=""
                                                className="exercise-icon"
                                                width="16"
                                                height="16"
                                            />
                                        )}
                                        <label
                                            htmlFor={`checkbox-${activity.id}`}
                                            className="checkbox-label"
                                        >
                                            <span
                                                className="activity-name"
                                                style={{ color: muscleGroups[activity.muscleGroup]?.color || '#ffffff' }}
                                            >
                                                {activity.name}
                                            </span>
                                        </label>
                                    </div>
                                    <button
                                        className="only-button"
                                        onClick={() => handleOnlyClick(activity.id)}
                                    >
                                        ONLY
                                    </button>
                                </div>
                            );
                        })
                    ) : (
                        // Cardio mode activities - only show if there's cardio data for this month
                        // Cardio mode activities - only show if there's cardio data for this month
                        Object.keys(cardioWorkouts).length > 0 ? (
                            (() => {
                                // Define the desired order for cardio exercises
                                const cardioOrder = ['Elliptical', 'Treadmill', 'Jogging', 'Mission Peak', 'Summit'];

                                // Get the list of cardio exercises that exist in the current month's workouts
                                const cardioExercisesInCurrentMonth = new Set();
                                Object.keys(cardioWorkouts).forEach(dateKey => {
                                    const exercisesForDate = cardioWorkouts[dateKey];
                                    Object.keys(exercisesForDate).forEach(exerciseId => {
                                        cardioExercisesInCurrentMonth.add(exerciseId);
                                    });
                                });

                                // Create and sort the cardio activities - ONLY include exercises that exist in current month
                                const sortedCardioActivities = Object.entries(cardioExercises)
                                    .filter(([id, exercise]) =>
                                        cardioExercisesInCurrentMonth.has(id) && // Only show exercises with data this month
                                        exercise.name.toLowerCase().includes(searchTerm.toLowerCase())
                                    )
                                    .sort(([idA, exerciseA], [idB, exerciseB]) => {
                                        // Sort by predefined order
                                        const orderA = cardioOrder.indexOf(exerciseA.name);
                                        const orderB = cardioOrder.indexOf(exerciseB.name);

                                        // If both are in the order list, sort by that order
                                        if (orderA !== -1 && orderB !== -1) {
                                            return orderA - orderB;
                                        }

                                        // If only one is in the order list, it comes first
                                        if (orderA !== -1) return -1;
                                        if (orderB !== -1) return 1;

                                        // If neither is in the order list, sort alphabetically
                                        return exerciseA.name.localeCompare(exerciseB.name);
                                    });

                                return sortedCardioActivities.map(([id, exercise]) => {
                                    const iconPath = getCardioIconPath(id);

                                    return (
                                        <div key={id} className="activity-filter">
                                            <div className="checkbox-container">
                                                <input
                                                    type="checkbox"
                                                    id={`checkbox-${id}`}
                                                    checked={selectedCardioActivities.includes(id)}
                                                    onChange={() => handleActivityToggle(id)}
                                                    className="checkbox"
                                                />
                                                {iconPath && (
                                                    <img
                                                        style={{ paddingLeft: '4px' }}
                                                        src={iconPath}
                                                        alt=""
                                                        className="exercise-icon"
                                                        width="16"
                                                        height="16"
                                                    />
                                                )}
                                                <label
                                                    htmlFor={`checkbox-${id}`}
                                                    className="checkbox-label"
                                                >
                                                    <span
                                                        className="activity-name"
                                                        style={{ color: "#cadcfd" }}
                                                    >
                                                        {exercise.name}
                                                    </span>
                                                </label>
                                            </div>
                                            <button
                                                className="only-button"
                                                onClick={() => handleOnlyClick(id)}
                                            >
                                                ONLY
                                            </button>
                                        </div>
                                    );
                                });
                            })()
                        ) : (
                            // No cardio data for this month - don't show any filters
                            <div className="no-results"></div>
                        )
                    )}

                    {/* Show message when no results from search */}
                    {searchTerm && displayedActivities.length === 0 && mode === 'strength' && (
                        <div className="no-results">No exercises match your search</div>
                    )}
                    {searchTerm && Object.entries(cardioExercises).filter(([id, exercise]) =>
                        exercise.name.toLowerCase().includes(searchTerm.toLowerCase())
                    ).length === 0 && mode === 'cardio' && Object.keys(cardioWorkouts).length > 0 && (
                            <div className="no-results">No cardio activities match your search</div>
                        )}
                </div>
            </div>
            </>
            )}
        </div>
        </>
    );
};

export default WorkoutChart;