// ==================== GAME HOST MODULE ====================
let currentQuestionIndex = -1;
let totalQuestionsCount = 0;
let questionTimerInterval = null;
let currentPin = null;
let isGameHost = false;
let unsubQuestion = null;
let unsubScore = null;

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
            questions: myQuestions,
            hostId: user.uid,
            createdAt: firebase.firestore.FieldValue.serverTimestamp(),
            waitingForNext: true
        });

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
                const total = data.questions.length;
                const hasMore = idx + 1 < total;
                nextBtn.disabled = !(data.waitingForNext && hasMore);

                if (idx >= 0 && idx < total) {
                    currentQDiv.innerHTML = questionCardHtml(data.questions[idx], idx, total);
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

        // FIX: use ?? (not ||) so index 0 is not treated as "no index"
        const nextIdx = (data.currentIndex ?? -1) + 1;

        if (nextIdx >= data.questions.length) {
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
            question: data.questions[nextIdx],
            startedAt: firebase.firestore.FieldValue.serverTimestamp(),
            expiresAt: firebase.firestore.Timestamp.fromDate(expiresAt),
            isActive: true,
            index: nextIdx,
            version: Date.now()
        });

        currentQuestionIndex = nextIdx;

        // Close the question after 15 seconds
        questionTimerInterval = setTimeout(async () => {
            try {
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

console.log('✅ Game host module loaded');
