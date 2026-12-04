// ==================== GAME PLAYER MODULE ====================
let myStudentId = null;
let canAnswer = true;
let hasAnsweredCurrent = false;
let studentTimerInterval = null;
let lastQuestionVersion = null;

const WAIT_HTML = (msg) => `<div class="text-center" style="color: var(--text-secondary); padding: 40px;">${msg}</div>`;

function joinError(msg) {
    const el = document.getElementById('joinError');
    el.innerHTML = msg;
    el.classList.remove('hidden');
}

async function joinGame() {
    const name = document.getElementById('studentName').value.trim();
    const pin = document.getElementById('gamePinStudent').value.trim();
    document.getElementById('joinError').classList.add('hidden');

    if (!name || !pin) return joinError('Please enter your name and game PIN');
    if (!/^\d{6}$/.test(pin)) return joinError('PIN must be exactly 6 digits');

    setLoading(true, '🔗 Connecting to game...');

    try {
        const gameRef = db.collection('games').doc(pin);
        const gameDoc = await gameRef.get();

        if (!gameDoc.exists) return joinError('Game not found! Check the PIN and try again.');
        if (gameDoc.data().status === 'ended') return joinError('This game has already ended.');

        const user = await ensureAnonymousAuth();
        myStudentId = user.uid;
        currentGameRef = gameRef;
        currentPin = pin;

        await gameRef.collection('players').doc(myStudentId).set({
            name,
            score: 0,
            joinedAt: firebase.firestore.FieldValue.serverTimestamp()
        });

        hide('studentPanel');
        show('waitingArea');
        document.getElementById('studentNameDisplay').innerText = name;
        document.getElementById('pinDisplay').innerText = pin;
        document.getElementById('scoreDisplay').innerText = '0';
        lastQuestionVersion = null;

        unsubGame = gameRef.onSnapshot((doc) => {
            if (!doc.exists) return;
            const status = doc.data().status;
            if (status === 'waiting') {
                hide('quizArea'); show('waitingArea'); hide('resultsArea');
            } else if (status === 'active') {
                hide('waitingArea'); show('quizArea'); hide('resultsArea');
            } else if (status === 'ended') {
                hide('quizArea'); hide('waitingArea');
                showResults();
            }
        });

        unsubQuestion = gameRef.collection('activeQuestion').doc('current').onSnapshot((snap) => {
            const qd = document.getElementById('questionDisplay');
            const fb = document.getElementById('feedback');
            const timerDiv = document.getElementById('timer');

            if (!snap.exists) {
                qd.innerHTML = WAIT_HTML('⏳ Waiting for question...');
                timerDiv.innerText = '15';
                fb.innerHTML = '';
                lastQuestionVersion = null;
                return;
            }

            const data = snap.data();

            // FIX: handle "question closed" BEFORE the duplicate-version check
            if (!data.isActive) {
                canAnswer = false;
                if (studentTimerInterval) { clearInterval(studentTimerInterval); studentTimerInterval = null; }
                timerDiv.innerText = '0';
                document.querySelectorAll('.option, .tf-opt').forEach(el => el.style.pointerEvents = 'none');
                const btn = document.getElementById('submitAnsBtn'); if (btn) btn.disabled = true;
                const fbIn = document.getElementById('fbInput'); if (fbIn) fbIn.disabled = true;
                const numIn = document.getElementById('numInput'); if (numIn) numIn.disabled = true;
                if (!hasAnsweredCurrent && qd.innerHTML) {
                    fb.innerHTML = '<div class="feedback-wrong">⏰ Time\'s up! Wait for the next question.</div>';
                }
                return;
            }

            if (data.version && data.version === lastQuestionVersion) return; // same question, ignore
            lastQuestionVersion = data.version || null;

            canAnswer = true;
            hasAnsweredCurrent = false;

            const question = data.question;
            const expiry = data.expiresAt.toDate();
            const qIdx = data.index;

            fb.innerHTML = '';
            renderStudentQuestion(question);
            startStudentTimer(expiry);

            attachAnswerListener(question, async (answer) => {
                if (canAnswer && !hasAnsweredCurrent) {
                    hasAnsweredCurrent = true;
                    canAnswer = false;
                    await submitAnswer(answer, question, qIdx, expiry);
                }
            });
        }, (error) => console.error('Question listener error:', error));

        unsubScore = gameRef.collection('players').doc(myStudentId).onSnapshot((doc) => {
            if (doc.exists) document.getElementById('scoreDisplay').innerText = doc.data().score || 0;
        });

        showToast(`✅ Connected to game ${pin}!`, 'success');
    } catch (err) {
        joinError('Failed to join: ' + err.message);
        console.error(err);
    } finally {
        setLoading(false);
    }
}

function renderStudentQuestion(q) {
    const qd = document.getElementById('questionDisplay');
    const timerDiv = document.getElementById('timer');
    timerDiv.innerText = '15';
    timerDiv.classList.remove('timer-warning');
    const title = `<h2 style="margin-bottom: 20px;">${escapeHtml(q.text)}</h2>`;

    if (q.type === 'mc') {
        qd.innerHTML = title + `<div class="options">${q.options.map((opt, i) =>
            `<div class="option" data-ans="${i}">${String.fromCharCode(65 + i)}. ${escapeHtml(opt)}</div>`).join('')}</div>`;
    } else if (q.type === 'tf') {
        qd.innerHTML = title + `<div class="tf-group">
            <div class="tf-opt true" data-ans="true">✅ TRUE</div>
            <div class="tf-opt false" data-ans="false">❌ FALSE</div></div>`;
    } else if (q.type === 'fb' || q.type === 'num') {
        const id = q.type === 'fb' ? 'fbInput' : 'numInput';
        const type = q.type === 'fb' ? 'text' : 'number';
        qd.innerHTML = title + `<div class="options">
            <input type="${type}" ${type === 'number' ? 'step="any"' : ''} id="${id}" class="blank-input" placeholder="Type your answer..." style="margin-bottom: 15px;">
            <button id="submitAnsBtn" class="btn btn-primary btn-block">Submit Answer</button></div>`;
    }
}

function attachAnswerListener(q, handler) {
    if (q.type === 'mc') {
        document.querySelectorAll('.option').forEach(opt => {
            opt.onclick = () => handler(parseInt(opt.dataset.ans));
        });
    } else if (q.type === 'tf') {
        document.querySelectorAll('.tf-opt').forEach(opt => {
            opt.onclick = () => handler(opt.dataset.ans === 'true');
        });
    } else {
        const btn = document.getElementById('submitAnsBtn');
        if (!btn) return;
        btn.onclick = () => {
            const input = document.getElementById(q.type === 'fb' ? 'fbInput' : 'numInput');
            if (!input) return;
            const val = q.type === 'num' ? parseFloat(input.value) : input.value.trim();
            if (q.type === 'num' ? !isNaN(val) : val !== '') {
                handler(val);
            } else {
                showToast('Please enter an answer', 'error');
            }
        };
    }
}

function startStudentTimer(expiry) {
    if (studentTimerInterval) { clearInterval(studentTimerInterval); studentTimerInterval = null; }
    const timerDiv = document.getElementById('timer');
    timerDiv.classList.remove('timer-warning');

    const tick = () => {
        const remaining = Math.max(0, Math.ceil((expiry.getTime() - Date.now()) / 1000));
        timerDiv.innerText = remaining;
        timerDiv.classList.toggle('timer-warning', remaining <= 5 && remaining > 0);
        if (remaining <= 0 && studentTimerInterval) {
            clearInterval(studentTimerInterval);
            studentTimerInterval = null;
        }
    };
    tick();
    studentTimerInterval = setInterval(tick, 200);
}

async function submitAnswer(answer, q, qIdx, expiry) {
    // FIX: no answers after time is up
    if (Date.now() > expiry.getTime()) {
        showToast("Time's up!", 'error');
        canAnswer = false;
        return;
    }

    const isCorrect = validateAnswer(q, answer);
    const timeLeft = Math.max(0, (expiry.getTime() - Date.now()) / 1000);
    const points = calcPoints(q, timeLeft, isCorrect);

    const feedback = document.getElementById('feedback');
    feedback.innerHTML = isCorrect
        ? `<div class="feedback-correct">✅ CORRECT! +${points} points!</div>`
        : `<div class="feedback-wrong">❌ Wrong! The correct answer was: <strong>${escapeHtml(String(getCorrectAnswerText(q)))}</strong></div>`;

    document.querySelectorAll('.option, .tf-opt').forEach(el => {
        el.style.pointerEvents = 'none';
        const ans = q.type === 'mc' ? parseInt(el.dataset.ans) : el.dataset.ans === 'true';
        if (ans === q.correct) el.classList.add('correct');
        else if (ans === answer && !isCorrect) el.classList.add('wrong');
    });
    ['submitAnsBtn', 'fbInput', 'numInput'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.disabled = true;
    });

    try {
        const playerRef = currentGameRef.collection('players').doc(myStudentId);
        await playerRef.collection('answers').doc(`q${qIdx}`).set({
            answer, correct: isCorrect, points,
            timestamp: firebase.firestore.FieldValue.serverTimestamp()
        });
        // FIX: increment is safe even if two writes happen close together
        await playerRef.update({ score: firebase.firestore.FieldValue.increment(points) });
    } catch (err) {
        console.error('Submit error:', err);
        showToast('Failed to save answer', 'error');
    }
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

async function showResults() {
    if (!currentGameRef || !myStudentId) return;
    setLoading(true, 'Loading results...');

    try {
        const snap = await currentGameRef.collection('players').orderBy('score', 'desc').get();
        const players = [];
        let rank = 0, myScore = 0;

        // FIX: use docs.forEach so the index exists (was giving #NaN)
        snap.docs.forEach((doc, i) => {
            const d = doc.data();
            players.push({ name: d.name, score: d.score || 0 });
            if (doc.id === myStudentId) { rank = i + 1; myScore = d.score || 0; }
        });

        const medal = rank === 1 ? '#ffd700' : rank === 2 ? '#c0c0c0' : rank === 3 ? '#cd7f32' : '#fff';
        const area = document.getElementById('resultsArea');
        area.innerHTML = `
            <div class="card glass text-center" style="padding: 40px;">
                <div style="font-size: 60px; margin-bottom: 10px;">🏆</div>
                <h2 style="font-size: 2rem; margin-bottom: 5px;">Game Over!</h2>
                <div style="margin: 20px 0;">
                    <h3 style="color: var(--text-secondary);">Your Score</h3>
                    <div style="font-size: 3rem; font-weight: 800; background: linear-gradient(135deg, #ffd89b, #c7e9fb); -webkit-background-clip: text; background-clip: text; color: transparent;">${myScore}</div>
                </div>
                <div style="margin: 20px 0;">
                    <h3 style="color: var(--text-secondary);">Your Position</h3>
                    <div style="font-size: 2rem; font-weight: 700; color: ${medal};">#${rank} of ${players.length}</div>
                </div>
                <hr style="border: none; border-top: 1px solid rgba(255,255,255,0.1); margin: 24px 0;">
                <h3 style="margin-bottom: 16px;">🏆 Final Leaderboard</h3>
                <div style="max-height: 300px; overflow-y: auto;">
                    ${players.map((p, i) => `
                        <div class="leaderboard-entry ${i === 0 ? 'top1' : ''}"
                             style="${i + 1 === rank ? 'background: rgba(17,153,142,0.15); border: 1px solid rgba(17,153,142,0.3); font-weight: 700;' : ''}">
                            <span>${i === 0 ? '👑' : i + 1}. ${escapeHtml(p.name)} ${i + 1 === rank ? '(You)' : ''}</span>
                            <span>⭐ ${p.score}</span>
                        </div>`).join('')}
                </div>
                <button class="btn btn-primary mt-20" onclick="backToLanding()">🏠 Back to Home</button>
            </div>`;
        show('resultsArea');
        hide('quizArea');
    } catch (err) {
        console.error('Results error:', err);
    } finally {
        setLoading(false);
    }
}

console.log('✅ Game player module loaded');
