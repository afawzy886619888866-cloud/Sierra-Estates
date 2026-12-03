// In-memory AWS EC2 & Lambda stub for local/AI Studio execution.

export interface Ec2InstanceSummary {
  InstanceId: string;
  State?: { Name: string };
  InstanceType?: string;
  PublicIpAddress?: string;
  PrivateIpAddress?: string;
  LaunchTime?: string;
}

export interface LambdaFunctionSummary {
  FunctionName: string;
  Runtime?: string;
  LastModified?: string;
  MemorySize?: number;
}

export async function listInstances(): Promise<Ec2InstanceSummary[]> {
  return [];
}

export async function startInstance(_instanceId: string): Promise<void> {
  return;
}

export async function stopInstance(_instanceId: string): Promise<void> {
  return;
}

export async function listFunctions(): Promise<LambdaFunctionSummary[]> {
  return [];
}

export async function invokeLambda(functionName: string, payload?: unknown): Promise<Record<string, unknown>> {
  return { invoked: false, functionName, payload: payload ?? null, mode: 'stub' };
}
