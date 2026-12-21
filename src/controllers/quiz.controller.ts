import { Router } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import QuizService from "../services/quiz.service";
import AIService from "../services/ai.service";
import UserService from "../services/user.service";
import StudyChatService from "../services/study-chat.service";
import { AppError } from "../util/app.error";
import {
    MAX_QUESTIONS,
    QuizAttemptSchema,
    QuizChatSchema,
    QuizChatSendSchema,
    QuizEditSchema,
    QuizIdSchema,
    QuizMoreQuestionsSchema,
    QuizSaveSchema
} from "../schemas/saved.schem";

const router = Router();

/** Saves a quiz (from /ai/quiz or written by hand). */
router.post("/save", authenticateToken, async (req, res) => {
    const { body } = QuizSaveSchema.parse({ body: req.body ?? {} });

    const result = await QuizService.save({ ...body, userId: getAuthenticatedUserId(req) });

    return res.status(201).json(
        resConstructor(req, false, true, "Successfully saved quiz!", 201, { data: result })
    );
});

/** Every saved quiz, without the questions. */
router.post("/get", authenticateToken, async (req, res) => {
    const result = await QuizService.get(getAuthenticatedUserId(req));

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved quizzes", 200, { data: result })
    );
});

/** One quiz with its questions. */
router.post("/details", authenticateToken, validate(QuizIdSchema), async (req, res) => {
    const result = await QuizService.getSpecific({
        id: req.body.quizId,
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved quiz", 200, { data: result })
    );
});

router.put("/edit", authenticateToken, async (req, res) => {
    const { body } = QuizEditSchema.parse({ body: req.body ?? {} });

    const result = await QuizService.edit({ ...body, userId: getAuthenticatedUserId(req) });

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully edited quiz!", 200, { data: result })
    );
});

/** Records the score of one finished round. */
router.post("/attempt", authenticateToken, validate(QuizAttemptSchema), async (req, res) => {
    const result = await QuizService.addAttempt({
        quizId: req.body.quizId,
        score: req.body.score,
        total: req.body.total,
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Saved attempt", 200, { data: result })
    );
});

router.delete("/remove", authenticateToken, validate(QuizIdSchema), async (req, res) => {
    await QuizService.remove({
        id: req.body.quizId,
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully deleted quiz!", 200)
    );
});

/* ---------- More questions with AI ---------- */

/**
 * New questions for the quiz, NOT saved: the student picks which ones to
 * keep and saves them with /edit. One AI action.
 */
router.post("/more-questions", authenticateToken, async (req, res) => {
    const { body } = QuizMoreQuestionsSchema.parse({ body: req.body ?? {} });
    const userId = getAuthenticatedUserId(req);

    const [quiz, user] = await Promise.all([
        QuizService.getSpecific({ id: body.quizId, userId }),
        UserService.getUserById(userId)
    ]);
    if (!user) throw new AppError("No user found!", 404);

    const existing = quiz.questions ?? [];
    const room = MAX_QUESTIONS - existing.length;
    if (room <= 0) throw new AppError(`A quiz can have up to ${MAX_QUESTIONS} questions.`, 400);

    const result = await AIService.generateMoreQuestions({
        user,
        title: quiz.title,
        subjectName: quiz.subject?.name,
        topics: quiz.provided_information,
        notes: quiz.additional_data,
        existing,
        count: Math.min(body.count, room),
        instruction: body.instruction
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Generated new questions", 200, { data: result })
    );
});

/* ---------- Chat about the quiz ---------- */

router.post("/chat", authenticateToken, validate(QuizChatSchema), async (req, res) => {
    const result = await StudyChatService.list(getAuthenticatedUserId(req), "quiz", req.body.quizId);
    return res.status(200).json(resConstructor(req, false, true, "Retrieved chat", 200, { data: result }));
});

router.post("/chat/send", authenticateToken, async (req, res) => {
    const { body } = QuizChatSendSchema.parse({ body: req.body ?? {} });
    const result = await StudyChatService.send(getAuthenticatedUserId(req), "quiz", body.quizId, body.message);
    return res.status(200).json(resConstructor(req, false, true, "Answered", 200, { data: result }));
});

router.delete("/chat/clear", authenticateToken, validate(QuizChatSchema), async (req, res) => {
    const result = await StudyChatService.clear(getAuthenticatedUserId(req), "quiz", req.body.quizId);
    return res.status(200).json(resConstructor(req, false, true, "Chat cleared", 200, { data: result }));
});

export default router;
