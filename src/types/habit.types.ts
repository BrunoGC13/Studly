export interface HabitCreationInput {
    name: string;
    date: Date | string;
    userId: number;
}

export interface HabitUpdateInput {
    id: number;
    name: string;
    date: Date | string;
    userId: number;
}

export interface HabitRemovalInput {
    id: number;
    userId: number;
}

export interface HabitGetInput {
    id: number;
    userId: number;
}

export interface Habit {
    id: number;
    name: string;
    count: number;
    lastupdated: Date | string;
}