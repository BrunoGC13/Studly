import logger from "../util/logger";
import {OpenAI} from "openai";
import {ExamTopicSummary, ExamSummaryInput, QuizCreationInput, Quiz} from "../types/summaries/summary.types";
import {AppError} from "../util/app.error";
import {IUser} from "../types/user.types";
import pool from "../db/pool.db";

const client = new OpenAI();
const model = process.env.AI_MODEL || "gpt-5.6-luna"
const userLimit = Number(process.env.USER_AI_LIMIT) || 8

const quizSchema = {
    type: "object",
    properties: {
        questions: {
            type: "array",
            items: {
                type: "object",
                properties: {
                    question: {
                        type: "string",
                    },
                    answer: {
                        type: "string",
                    },
                    additional_wrong_answers: {
                        type: "array",
                        items: {
                            type: "string",
                        },
                    },
                },
                required: [
                    "question",
                    "answer",
                    "additional_wrong_answers",
                ],
                additionalProperties: false,
            },
        },
    },
    required: ["questions"],
    additionalProperties: false,
};

async function generateExamSummary(input: ExamSummaryInput): Promise<ExamTopicSummary> {
    if (!input) throw new AppError("No data provided!", 400);
    const { provided_information, exam, user } = input;
    let additional_data: string[] = [];
    let additional_files: File[] = [];

    if (await checkUserAIActions(user)) throw new AppError("User exceeded AI actions limit!", 429);

    if (input.additional_data != undefined) {
        additional_data = [];
        additional_data = input.additional_data;
    }

    if (input.additional_files != undefined) {
        additional_files = [];
        additional_files = input.additional_files;
    }

    const prompt = `
    You are a helpful AI assistant helping a student study for an upcoming exam. 
    Answer clearly and in a mid sized response with the information he is asking for. 
    The following topics were provided by the user: ${provided_information} .
    The following additional information/instructions/tags were provided by the user: ${additional_data}
    Note that additional files could be present.
    `;

    const uploadedFiles = await uploadMultipleFiles(additional_files);

    try {
        const response = await client.responses.create({
            model: model,
            input: [
                {
                    role: "user",
                    content: [
                        { type: "input_text", text: prompt },
                        ...uploadedFiles.map((f) => ({
                            type: "input_file" as const,
                            file_id: f.id,
                        })),
                    ],
                },
            ],
        });

        return {
            exam: exam,
            subject: exam.subject,
            model: model,
            provided_information: provided_information,
            user: user,
            summary: response.output_text,
            additional_data: additional_data,
            additional_files: additional_files
        }
    } catch (err) {
        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function generatePracticeQuiz(input: QuizCreationInput): Promise<Quiz> {
    if (!input) throw new AppError("No data provided!", 400);
    const { provided_information, subject, user, questions_needed } = input;
    let additional_data: string[] = [];
    let additional_files: File[] = [];

    if (await checkUserAIActions(user)) throw new AppError("User exceeded AI actions limit!", 429);

    if (input.additional_data != undefined) {
        additional_data = [];
        additional_data = input.additional_data;
    }

    if (input.additional_files != undefined) {
        additional_files = [];
        additional_files = input.additional_files;
    }

    const prompt = `
You are an expert educational assistant creating practice quizzes.

Create a quiz based on the following information:

Topics:
${provided_information.join(", ")}

Additional information and instructions:
${additional_data.join("\n")}

Requirements:
- Generate ${questions_needed} questions.
- Questions should test understanding, not just memorization.
- Each question must have one correct answer.
- Provide 3 additional wrong answers per question.
- Wrong answers should be plausible but clearly incorrect.
- Avoid duplicate questions.
- Ensure all questions are relevant to the provided material.
`;

    const uploadedFiles = await uploadMultipleFiles(additional_files);

    try {
        const response = await client.responses.create({
            model: model,
            input: [
                {
                    role: "user",
                    content: [
                        { type: "input_text", text: prompt },
                        ...uploadedFiles.map((f) => ({
                            type: "input_file" as const,
                            file_id: f.id,
                        })),
                    ],
                },
            ],
            text: {
                format: {
                    type: "json_schema",
                    name: "practice_quiz",
                    strict: true,
                    schema: quizSchema,
                },
            },
        });

        if (!response.output_text) {
            throw new AppError("Failed to generate quiz!", 500);
        }

        const generatedQuiz = JSON.parse(response.output_text);

        return {
            subject: subject,
            model: model,
            user: input.user,
            provided_information: provided_information,
            additional_data: additional_data,
            additional_files: additional_files,
            questions: generatedQuiz.questions,
        };
    } catch (err) {
        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function checkUserAIActions(user: IUser): Promise<boolean> {
    const query = `SELECT ai_actions FROM users WHERE id = $1`;
    try {
        const result = await pool.query<IUser>(query, [user.id]);
        if (result.rowCount == 0 || result.rowCount == null) throw new AppError("No user found!", 404);

        return result.rows[0].ai_actions > userLimit;
    } catch (err) {
        logger.error(err);
        throw new AppError("Internal Server Error", 500);
    }
}

async function uploadMultipleFiles(files: File[]) {
    // Returns an array of OpenAI FileObjects with their IDs
    return await Promise.all(
        files.map((file) =>
            client.files.create({
                file: file,
                purpose: "user_data",
            })
        )
    );
}

export = {
    generateExamSummary,
    generatePracticeQuiz,
    checkUserAIActions
}