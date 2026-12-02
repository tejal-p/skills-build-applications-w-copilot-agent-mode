import { Types } from 'mongoose';
import { Activity, Team, User, Workout } from '../models/index.js';

function httpError(message: string, status: number) {
  return Object.assign(new Error(message), { status });
}

export async function listActivities() {
  return Activity.find().lean();
}

export async function createActivity(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || !('userId' in input) || !('teamId' in input) || !('type' in input) || !('minutes' in input)) {
    throw httpError('userId, teamId, type, and minutes are required', 400);
  }
  const { userId, teamId, type, minutes } = input;
  if (typeof userId !== 'string' || !Types.ObjectId.isValid(userId)
    || typeof teamId !== 'string' || !Types.ObjectId.isValid(teamId)) {
    throw httpError('userId and teamId must be valid IDs', 400);
  }
  if (typeof type !== 'string' || !type.trim() || typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    throw httpError('type and positive minutes are required', 400);
  }
  const [user, team] = await Promise.all([User.exists({ _id: userId }), Team.exists({ _id: teamId })]);
  if (!user || !team) {
    throw httpError('The specified user or team does not exist', 404);
  }
  return Activity.create({
    user: userId,
    team: teamId,
    type: type.trim(),
    minutes,
    points: minutes,
    occurredAt: new Date(),
  });
}

export async function listTeams() {
  return Team.find().lean();
}

export async function createTeam(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw httpError('A team object is required', 400);
  }
  const { name, mascot, members } = input as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim()) {
    throw httpError('Team name is required', 400);
  }
  if (typeof mascot !== 'string' || !mascot.trim()) {
    throw httpError('Team mascot is required', 400);
  }
  if (members !== undefined && !Array.isArray(members)) {
    throw httpError('Team members must be an array of user IDs', 400);
  }
  const memberIds = (members ?? []) as unknown[];
  if (!memberIds.every((memberId): memberId is string => typeof memberId === 'string' && Types.ObjectId.isValid(memberId))) {
    throw httpError('Team members must contain valid user IDs', 400);
  }
  if (memberIds.length > 0) {
    const foundMembers = await User.countDocuments({ _id: { $in: memberIds } });
    if (foundMembers !== memberIds.length) {
      throw httpError('One or more team members do not exist', 404);
    }
  }
  return Team.create({ name: name.trim(), mascot: mascot.trim(), members: memberIds });
}

export async function getLeaderboard() {
  const [teams, totals] = await Promise.all([
    Team.find().select('_id name').lean(),
    Activity.aggregate<{ _id: Types.ObjectId; totalPoints: number }>([
      { $group: { _id: '$team', totalPoints: { $sum: '$points' } } },
    ]),
  ]);
  const pointsByTeam = new Map(totals.map(({ _id, totalPoints }) => [_id.toString(), totalPoints]));
  return teams
    .map(({ _id, name }) => ({ teamName: name, totalPoints: pointsByTeam.get(_id.toString()) ?? 0 }))
    .sort((a, b) => b.totalPoints - a.totalPoints || a.teamName.localeCompare(b.teamName))
    .map((team, index) => ({ ...team, rank: index + 1 }));
}

export async function suggestWorkouts(userEmail: string) {
  const user = await User.findOne({ email: userEmail.trim().toLowerCase() }).lean();
  if (!user) {
    throw httpError('User not found', 404);
  }

  const [recentActivities, workouts] = await Promise.all([
    Activity.find({ user: user._id }).sort({ occurredAt: -1 }).limit(5).lean(),
    Workout.find().lean(),
  ]);
  const recentType = recentActivities[0]?.type;
  const activityFocus = recentType === 'run' || recentType === 'cycle' ? 'endurance' : recentType;
  const preferredFocus = workouts.some(({ focus }) => focus.toLowerCase() === user.fitnessGoal.toLowerCase())
    ? user.fitnessGoal
    : activityFocus;
  const matchingWorkouts = workouts.filter(({ focus }) => focus.toLowerCase() === preferredFocus.toLowerCase());
  const candidates = matchingWorkouts.length > 0 ? matchingWorkouts : workouts;
  const reason = recentType
    ? `Recommended based on your ${user.fitnessGoal} goal and recent ${recentType} activity.`
    : `Recommended to support your ${user.fitnessGoal} goal.`;
  return candidates.map((workout) => ({ ...workout, reason }));
}

export { User };
