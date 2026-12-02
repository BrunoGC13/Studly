import logger from "../util/logger";
import {OpenAI} from "openai";
import {ExamTopicSummary, ExamSummaryInput, QuizCreationInput, Quiz} from "../types/summaries/summary.types";
import {AppError} from "../util/app.error";
import SubjectService from '../services/subject.service'
import {IUser} from "../types/user.types";
import pool from "../db/pool.db";

const client = new OpenAI();
const model = process.env.AI_MODEL || "gpt-5.6-luna"
const userLimit = Number(process.env.USER_AI_LIMIT) || 8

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
            subject: await SubjectService.getSpecific(input.user.id, input.exam.subject),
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
    const { provided_information, subject, user } = input;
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
    You are a helpful AI assistant creating a practice quiz for a student.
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
            subject: subject,
            model: model,
            provided_information: provided_information,
            user: user,
            additional_data: additional_data,
            additional_files: additional_files,
            questions:
        }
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