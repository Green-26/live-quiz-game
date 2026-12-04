// ==================== GAME HOST MODULE ====================
let currentQuestionIndex = -1;
let totalQuestionsCount = 0;
let questionTimerInterval = null;
let currentPin = null;
let isGameHost = false;
let unsubQuestion = null;
let unsubScore = null;
let unsubAnswers = null;
let unsubResult = null;
let hostQuestions = [];   // full questions WITH answers (host only)
let questionExpiry = {};  // qIndex -> expiry time (ms)

function questionCardHtml(q, idx, total) {
    return `
        <div style="margin-bottom: 8px;"><strong style="color: #ffd89b;">Question ${idx + 1}/${total}</strong></div>
        <div style="font-size: 1.1rem; margin-bottom: 8px;">${escapeHtml(q.text)}</div>
        <div style="color: var(--text-secondary); font-size: 0.9rem;">
            <span style="background: rgba(102,126,234,0.2); padding: 2px 10px; border-radius: 12px; border: 1px solid rgba(102,126,234,0.3);">${q.type.toUpperCase()}</span>
            <span style="margin-left: 10px;">🎯 ${q.points} pts | ${q.difficulty}</span>
        </div>`;
}

async function createGame() {
    if (!myQuestions.length) { showToast('Add questions first!', 'error'); return; }
    setLoading(true, '🚀 Creating game...');

    try {
        const user = await ensureAnonymousAuth();

        // Find a PIN that is not already used
        let pin, gameRef;
        for (let i = 0; i < 5; i++) {
            pin = Math.floor(100000 + Math.random() * 900000).toString();
            gameRef = db.collection('games').doc(pin);
            if (!(await gameRef.get()).exists) break;
            pin = null;
        }
        if (!pin) throw new Error('Could not create a free PIN, try again');

        currentPin = pin;
        currentQuestionIndex = -1;
        totalQuestionsCount = myQuestions.length;

        await gameRef.set({
            pin,
            status: 'waiting',
            currentIndex: -1,
            questionCount: myQuestions.length,
            hostId: user.uid,
            createdAt: firebase.firestore.FieldValue.serverTimestamp(),
            waitingForNext: true
        });
        // Answer key: readable ONLY by the host (see firestore.rules)
        await gameRef.collection('private').doc('quiz').set({ questions: myQuestions });
        hostQuestions = myQuestions.slice();
        questionExpiry = {};

        currentGameRef = gameRef;
        isGameHost = true;

        hide('hostPanel');
        show('gameDashboard');
        document.getElementById('gamePin').innerText = pin;

        unsubGame = gameRef.onSnapshot((doc) => {
            if (!doc.exists) return;
            const data = doc.data();
            const startBtn = document.getElementById('startGameControl');
            const nextBtn = document.getElementById('nextControl');
            const endBtn = document.getElementById('endControl');
            const currentQDiv = document.getElementById('currentQDisplay');
            const statusDiv = document.getElementById('statusMsg');

            if (data.status === 'waiting') {
                startBtn.disabled = false; startBtn.textContent = '▶ START';
                nextBtn.disabled = true; endBtn.disabled = true;
                currentQDiv.innerHTML = '<span style="color: var(--text-secondary);">Game created. Click START when ready.</span>';
                statusDiv.innerHTML = `📌 PIN: <strong style="color: #ffd89b;">${pin}</strong> — Share with students. Click START when ready.`;
            } else if (data.status === 'active') {
                startBtn.disabled = true; startBtn.textContent = '✓ ACTIVE';
                endBtn.disabled = false;
                const idx = data.currentIndex;
                const total = data.questionCount;
                const hasMore = idx + 1 < total;
                nextBtn.disabled = !(data.waitingForNext && hasMore);

                if (idx >= 0 && idx < total && hostQuestions[idx]) {
                    currentQDiv.innerHTML = questionCardHtml(hostQuestions[idx], idx, total);
                    if (data.waitingForNext) {
                        statusDiv.innerHTML = hasMore
                            ? `⏰ Time's up for Question ${idx + 1}! Click NEXT to continue.`
                            : `🏁 That was the last question. Click END to show the results.`;
                    } else {
                        statusDiv.innerHTML = `📢 Question ${idx + 1}/${total} is LIVE! Students are answering...`;
                    }
                } else {
                    currentQDiv.innerHTML = '<span style="color: var(--text-secondary);">Ready. Click NEXT to send the first question.</span>';
                    statusDiv.innerHTML = '🚀 Game active! Click NEXT to begin.';
                }
            } else if (data.status === 'ended') {
                startBtn.disabled = true; startBtn.textContent = 'ENDED';
                nextBtn.disabled = true; endBtn.disabled = true;
                currentQDiv.innerHTML = '<span style="color: #ffd89b; font-weight: 700;">🏆 Game has ended!</span>';
                statusDiv.innerHTML = '🏁 Game Over! Thanks for playing.';
            }
        });

        unsubPlayers = gameRef.collection('players').onSnapshot((snap) => {
            const players = [];
            snap.forEach(doc => players.push({ id: doc.id, ...doc.data() }));
            players.sort((a, b) => (b.score || 0) - (a.score || 0));

            const container = document.getElementById('leaderboard');
            const countDiv = document.getElementById('playerCount');

            if (!players.length) {
                container.innerHTML = '<div class="leaderboard-entry" style="color: var(--text-secondary);">No players yet. Share the PIN!</div>';
                countDiv.innerHTML = '👥 0 players joined';
            } else {
                container.innerHTML = players.map((p, i) => `
                    <div class="leaderboard-entry ${i === 0 ? 'top1' : ''}">
                        <span>${i === 0 ? '👑' : i + 1}. ${escapeHtml(p.name)}</span>
                        <span>⭐ ${p.score || 0}</span>
                    </div>`).join('');
                countDiv.innerHTML = `👥 ${players.length} player${players.length !== 1 ? 's' : ''} joined`;
            }

            const sum = players.reduce((s, p) => s + (p.score || 0), 0);
            document.getElementById('statTotal').innerText = players.length;
            document.getElementById('statAvg').innerText = players.length ? Math.round(sum / players.length) : 0;
            document.getElementById('statTop').innerText = players.length ? (players[0].score || 0) : 0;
        });

        startGrading();
        showToast(`Game created! PIN: ${pin}`, 'success');
    } catch (err) {
        showToast('Error: ' + err.message, 'error');
        console.error(err);
    } finally {
        setLoading(false);
    }
}

async function startGame() {
    if (!currentGameRef) return;
    setLoading(true, '▶ Starting game...');
    try {
        await currentGameRef.update({ status: 'active', currentIndex: -1, waitingForNext: true });
        showToast('Game started!', 'success');
    } catch (err) {
        showToast('Failed to start: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

async function nextQuestion() {
    if (!currentGameRef) { showToast('No active game found', 'error'); return; }
    setLoading(true, '🔄 Sending question to students...');

    try {
        const data = (await currentGameRef.get()).data();

        if (data.status !== 'active') {
            showToast('Game is not active. Click START first.', 'error');
            return;
        }

        if (!hostQuestions.length) {
            hostQuestions = (await currentGameRef.collection('private').doc('quiz').get()).data().questions;
        }

        // FIX: use ?? (not ||) so index 0 is not treated as "no index"
        const nextIdx = (data.currentIndex ?? -1) + 1;

        if (nextIdx >= data.questionCount) {
            await currentGameRef.update({
                status: 'ended',
                endedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            showToast('🎉 Quiz completed!', 'success');
            return;
        }

        if (questionTimerInterval) { clearTimeout(questionTimerInterval); questionTimerInterval = null; }

        const activeRef = currentGameRef.collection('activeQuestion').doc('current');
        const expiresAt = new Date(Date.now() + 15000);

        await currentGameRef.update({
            currentIndex: nextIdx,
            waitingForNext: false,
            questionSentAt: firebase.firestore.FieldValue.serverTimestamp()
        });

        await activeRef.set({
            question: stripAnswer(hostQuestions[nextIdx]),   // no correct answer sent to players
            startedAt: firebase.firestore.FieldValue.serverTimestamp(),
            expiresAt: firebase.firestore.Timestamp.fromDate(expiresAt),
            isActive: true,
            index: nextIdx,
            qid: String(nextIdx),
            version: Date.now()
        });

        currentQuestionIndex = nextIdx;
        questionExpiry[nextIdx] = expiresAt.getTime();

        // Close the question after 15 seconds
        questionTimerInterval = setTimeout(async () => {
            try {
                // Reveal the correct answer only now that time is up
                const rq = hostQuestions[nextIdx];
                await currentGameRef.collection('reveals').doc(String(nextIdx)).set({
                    index: nextIdx,
                    correctText: String(getCorrectAnswerText(rq)),
                    correct: rq.correct
                });
                await activeRef.update({
                    isActive: false,
                    stoppedAt: firebase.firestore.FieldValue.serverTimestamp()
                });
                await currentGameRef.update({ waitingForNext: true });
            } catch (e) {
                console.error('Timer error:', e);
            }
        }, 15000);

        showToast(`✅ Question ${nextIdx + 1} sent to all students!`, 'success');
    } catch (err) {
        showToast('❌ Error: ' + err.message, 'error');
        console.error('Next question error:', err);
    } finally {
        setLoading(false);
    }
}

async function endGame() {
    if (!currentGameRef) return;
    setLoading(true, '⏹ Ending game...');
    try {
        if (questionTimerInterval) { clearTimeout(questionTimerInterval); questionTimerInterval = null; }
        await currentGameRef.update({
            status: 'ended',
            endedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        showToast('Game ended successfully', 'success');
    } catch (err) {
        showToast('Failed to end: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

// ==================== SECURE GRADING (host only) ====================
function stripAnswer(q) {
    const { correct, ...safe } = q;
    return safe;
}

function validateAnswer(q, a) {
    if (q.type === 'mc') return a === q.correct;
    if (q.type === 'tf') return String(a) === String(q.correct);
    if (q.type === 'fb') return String(a).toLowerCase().trim() === String(q.correct).toLowerCase().trim();
    if (q.type === 'num') return Math.abs(parseFloat(a) - q.correct) <= 0.01;
    return false;
}

function calcPoints(q, timeLeft, correct) {
    if (!correct) return 0;
    const bonus = Math.floor((timeLeft / 15) * 50);
    const mult = { easy: 1, medium: 1.5, hard: 2 };
    return Math.floor((q.points + bonus) * (mult[q.difficulty] || 1));
}

function startGrading() {
    if (unsubAnswers) unsubAnswers();
    unsubAnswers = currentGameRef.collection('answers').onSnapshot((snap) => {
        snap.docChanges().forEach(ch => { if (ch.type === 'added') gradeAnswer(ch.doc); });
    });
}

async function gradeAnswer(docSnap) {
    const a = docSnap.data({ serverTimestamps: 'estimate' });
    const idx = Number(a.qid);
    const q = hostQuestions[idx];
    if (!q) return;

    const isCorrect = validateAnswer(q, a.answer);
    const submitted = a.submittedAt ? a.submittedAt.toMillis() : Date.now();
    const expires = questionExpiry[idx] || submitted;
    const timeLeft = Math.min(15, Math.max(0, (expires - submitted) / 1000));
    const points = calcPoints(q, timeLeft, isCorrect);

    const resRef = currentGameRef.collection('results').doc(docSnap.id);
    const playerRef = currentGameRef.collection('players').doc(a.uid);
    try {
        await db.runTransaction(async (tx) => {
            if ((await tx.get(resRef)).exists) return;   // never grade twice
            tx.set(resRef, { uid: a.uid, qid: a.qid, correct: isCorrect, points });
            if (points) tx.update(playerRef, { score: firebase.firestore.FieldValue.increment(points) });
        });
    } catch (e) {
        console.error('Grading error:', e);
    }
}

console.log('✅ Game host module loaded');
