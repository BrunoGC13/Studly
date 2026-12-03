import { Router, Request } from "express";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import { AppError } from "../util/app.error";
import { pdfUpload, isPdf } from "../middleware/upload.middleware";
import { ExamSummarySchema, QuizCreationSchema } from "../schemas/ai.schem";
import { AIFileInput } from "../types/summaries/summary.types";
import AIService from "../services/ai.service";
import ExamService from "../services/exam.service";
import SubjectService from "../services/subject.service";
import UserService from "../services/user.service";

const router = Router();

const MAX_FILES = 5;
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

const uploadFiles = pdfUpload({ field: "additional_files", maxFiles: MAX_FILES, maxFileSize: MAX_FILE_SIZE });

function getFiles(req: Request): AIFileInput[] {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.some((file) => !isPdf(file.buffer))) {
        throw new AppError("Only PDF files are supported!", 415);
    }
    return files.map((file) => ({
        originalname: file.originalname,
        mimetype: file.mimetype,
        buffer: file.buffer
    }));
}

async function getUser(userId: number) {
    const user = await UserService.getUserById(userId);
    if (!user) throw new AppError("No user found!", 404);
    return user;
}

// The schemas are parsed here instead of with validate(): validate() only
// checks the request and doesn't hand back the coerced values (numbers and
// lists from multipart strings), which these routes need.

router.post("/exam-summary", authenticateToken, uploadFiles, async (req, res) => {
    const userId = getAuthenticatedUserId(req);
    const { body } = ExamSummarySchema.parse({ body: req.body ?? {} });

    const [user, exam] = await Promise.all([
        getUser(userId),
        ExamService.getSpecific(userId, body.examId)
    ]);
    if (!exam) throw new AppError("Exam not found!", 404);

    const provided_information = body.provided_information ?? exam.topics ?? [];
    if (!provided_information.length) {
        throw new AppError("Please provide the topics to summarise!", 400);
    }

    const result = await AIService.generateExamSummary({
        provided_information,
        additional_data: body.additional_data,
        additional_files: getFiles(req),
        user,
        exam
    });

    // Never send the user row (password hash, tokens) back to the client.
    const { user: _user, ...data } = result;

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully generated exam summary!", 200, { data })
    );
});

router.post("/quiz", authenticateToken, uploadFiles, async (req, res) => {
    const userId = getAuthenticatedUserId(req);
    const { body } = QuizCreationSchema.parse({ body: req.body ?? {} });

    const [user, subject] = await Promise.all([
        getUser(userId),
        SubjectService.getSpecific(userId, body.subjectId)
    ]);
    if (!subject) throw new AppError("Subject not found!", 404);

    const result = await AIService.generatePracticeQuiz({
        provided_information: body.provided_information,
        additional_data: body.additional_data,
        additional_files: getFiles(req),
        questions_needed: body.questions_needed,
        user,
        subject
    });

    // Never send the user row (password hash, tokens) back to the client.
    const { user: _user, ...data } = result;

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully generated quiz!", 200, { data })
    );
});

export default router;
