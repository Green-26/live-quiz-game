// ==================== APP.JS - MAIN ENTRY POINT ====================
// Each action shows/hides its own loading screen, so no setLoading() here.

document.addEventListener('DOMContentLoaded', () => {
    // Also stop the new secure-mode listeners when leaving a game
    const baseCleanup = window.cleanupListeners;
    window.cleanupListeners = function () {
        if (unsubAnswers) { unsubAnswers(); unsubAnswers = null; }
        if (unsubResult) { unsubResult(); unsubResult = null; }
        baseCleanup();
    };

    init3D();

    // Navigation
    document.getElementById('hostBtn').onclick = showHost;
    document.getElementById('studentJoinBtn').onclick = showStudent;
    document.getElementById('backHostBtn').onclick = backToLanding;
    document.getElementById('backStudentBtn').onclick = backToLanding;
    document.getElementById('exitControl').onclick = backToLanding;

    // Question builder
    document.getElementById('addQBtn').onclick = addQuestion;
    document.getElementById('sampleBtn').onclick = addSamples;
    document.getElementById('clearBtn').onclick = clearQuestions;
    document.getElementById('qType').onchange = renderQuestionForm;
    document.getElementById('createGameBtn').onclick = createGame;

    // Game controls
    document.getElementById('startGameControl').onclick = startGame;
    document.getElementById('nextControl').onclick = nextQuestion;
    document.getElementById('endControl').onclick = endGame;

    // Join
    document.getElementById('joinGameControl').onclick = joinGame;
    ['studentName', 'gamePinStudent'].forEach(id => {
        document.getElementById(id).addEventListener('keypress', (e) => {
            if (e.key === 'Enter') joinGame();
        });
    });

    renderQuestionForm();
    console.log('✅ SmartQuiz Live ready!');
});
