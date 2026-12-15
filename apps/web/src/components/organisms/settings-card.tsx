import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/atoms/card";
import { EnvBadge, type EnvBadgeProps } from "@/components/molecules/env-badge";

export type SettingsCardProps = {
  environment: EnvBadgeProps["environment"];
  commit: string;
};

export function SettingsCard({ environment, commit }: SettingsCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Deployment</CardTitle>
        <CardDescription>
          Where this build of WorkBot is running.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-3">
          <dt className="text-muted-foreground">Environment</dt>
          <dd>
            <EnvBadge environment={environment} />
          </dd>
          <dt className="text-muted-foreground">Commit</dt>
          <dd>
            <code className="font-mono">{commit}</code>
          </dd>
        </dl>
      </CardContent>
    </Card>
  );
}
