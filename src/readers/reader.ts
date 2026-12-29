/** What the readers of chat apps on this Mac have in common. */
export const ME = "me";

export type Problem = "missing" | "denied" | "busy" | "unfamiliar";
export class ReaderError extends Error {
  readonly problem: Problem;
  constructor(problem: Problem, message: string) {
    super(message);
    this.problem = problem;
  }
}

export interface GroupChat {
  id: number;
  name: string;
  /** Includes the owner of this Mac. */
  members: number;
  messages: number;
  firstAt: number;
  lastAt: number;
  /** Other records with the same name and exactly the same members. */
  twins: number[];
}
