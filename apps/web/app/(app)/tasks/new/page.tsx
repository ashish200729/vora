import { ChatHomeView } from '@/components/chat/chat-home-view';

type GitHubResult = 'connected' | 'cancelled' | 'permissions' | 'error';
const githubResults = new Set<string>(['connected', 'cancelled', 'permissions', 'error']);

export default async function NewTaskPage({
  searchParams,
}: {
  searchParams: Promise<{ github?: string | string[] }>;
}) {
  const github = (await searchParams).github;
  const result =
    typeof github === 'string' && githubResults.has(github) ? (github as GitHubResult) : undefined;
  return <ChatHomeView githubResult={result} />;
}
