import { Router, Request } from "express";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import { AppError } from "../util/app.error";
import { pdfUpload, isPdf, MAX_PDF_SIZE } from "../middleware/upload.middleware";
import { ExamSummarySchema, FreeSummarySchema, QuizCreationSchema } from "../schemas/ai.schem";
import { AIFileInput } from "../types/summaries/summary.types";
import AIService from "../services/ai.service";
import ExamService from "../services/exam.service";
import SubjectService from "../services/subject.service";
import UserService from "../services/user.service";
import PDFService from "../services/pdf.service";

const router = Router();

const MAX_FILES = 5;
/** Uploaded PDFs and worksheets together, so one request stays a sane size. */
const MAX_TOTAL_SIZE = 50 * 1024 * 1024; // 50 MB

const uploadFiles = pdfUpload({ field: "additional_files", maxFiles: MAX_FILES, maxFileSize: MAX_PDF_SIZE, multiple: true });

/**
 * The PDFs sent with the request plus the worksheets the student picked from
 * their collection.
 */
async function getFiles(req: Request, userId: number, worksheetIds: number[] = []): Promise<AIFileInput[]> {
    const uploaded = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (uploaded.some((file) => !isPdf(file.buffer))) {
        throw new AppError("Only PDF files are supported!", 415);
    }

    const files: AIFileInput[] = [
        ...uploaded.map((file) => ({
            originalname: file.originalname,
            mimetype: file.mimetype,
            buffer: file.buffer
        })),
        ...(await PDFService.getFiles(userId, worksheetIds))
    ];

    const total = files.reduce((sum, file) => sum + file.buffer.length, 0);
    if (total > MAX_TOTAL_SIZE) {
        throw new AppError("The attached PDFs are too large together (max 50 MB)!", 413);
    }

    return files;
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
        additional_files: await getFiles(req, userId, body.worksheetIds),
        user,
        exam
    });

    // Never send the user row (password hash, tokens) back to the client.
    const { user: _user, ...data } = result;

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully generated exam summary!", 200, { data })
    );
});

/** Summary from plain text and topics; no exam or subject needed. */
router.post("/summary", authenticateToken, uploadFiles, async (req, res) => {
    const userId = getAuthenticatedUserId(req);
    const { body } = FreeSummarySchema.parse({ body: req.body ?? {} });

    const user = await getUser(userId);

    const result = await AIService.generateSummary({
        title: body.title,
        text: body.text,
        provided_information: body.provided_information,
        additional_data: body.additional_data,
        additional_files: await getFiles(req, userId, body.worksheetIds),
        user
    });

    // Never send the user row (password hash, tokens) back to the client.
    const { user: _user, ...data } = result;

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully generated summary!", 200, { data })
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
        additional_files: await getFiles(req, userId, body.worksheetIds),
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
