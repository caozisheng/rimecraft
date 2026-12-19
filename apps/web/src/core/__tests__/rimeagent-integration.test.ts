import { describe, expect, test, afterEach } from "bun:test";
import {
	ExpertRoleRegistry,
	ToolRegistry,
	buildSystemPrompt,
	registerLLMBackendFor,
	runAgentLoop,
	SWITCH_ROLE_TOOL_NAME,
	type AgentLLMConfig,
	type LLMBackend,
	type StreamChunk,
} from "rimeagent";
import { registerGameExpertRoles, GAME_EXPERT_ROLES } from "../agent-roles";
import {
	getIdentityPrompt,
	getWorkRules,
	getGamePromptLayers,
} from "../agent-prompts";

describe("rimeagent integration", () => {
	const unregisters: Array<() => void> = [];

	afterEach(() => {
		while (unregisters.length > 0) {
			unregisters.pop()?.();
		}
		ToolRegistry.clear();
	});

	test("registers all game expert roles in ExpertRoleRegistry", () => {
		registerGameExpertRoles();
		const registeredIds = ExpertRoleRegistry.getAll().map((r) => r.id);
		for (const role of GAME_EXPERT_ROLES) {
			expect(registeredIds).toContain(role);
			expect(
				ExpertRoleRegistry.getSystemPrompt(role, "zh").length,
			).toBeGreaterThan(0);
			expect(
				ExpertRoleRegistry.getSystemPrompt(role, "en").length,
			).toBeGreaterThan(0);
		}
		expect(ExpertRoleRegistry.get("director")?.isOrchestrator).toBe(true);
	});

	test("builds system prompt with game layers", () => {
		const prompt = buildSystemPrompt({
			identity: getIdentityPrompt("en"),
			workRules: getWorkRules("en"),
			customLayers: getGamePromptLayers("en"),
		});
		expect(prompt).toContain("Phaser 4");
		expect(prompt).toContain("GAME_CONFIG");
	});

	test("runs runAgentLoop with openrime/rimeagent backend routing and tool definitions", async () => {
		registerGameExpertRoles();
		ToolRegistry.register({
			name: "ping",
			description: "Ping tool",
			parameters: { type: "object", properties: {} },
			async execute() {
				return { success: true, message: "pong" };
			},
		});

		const llmConfig: AgentLLMConfig = {
			baseUrl: "https://example.invalid/v1",
			apiKey: "test-key",
			model: "test-model",
			provider: "openai",
		};

		let capturedToolNames: string[] = [];
		const mockBackend: LLMBackend = {
			type: "mock",
			async *streamChat(
				_config,
				_messages,
				_signal,
				tools,
			): AsyncGenerator<StreamChunk> {
				capturedToolNames = (tools ?? []).map((t) => t.function.name);
				yield { type: "content_delta", delta: "Hello " };
				yield { type: "content_delta", delta: "RimeCraft" };
				yield {
					type: "done",
					usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 },
				};
			},
		};

		unregisters.push(
			registerLLMBackendFor((c) => c === llmConfig, mockBackend),
		);

		const events = [];
		for await (const event of runAgentLoop({
			messages: [
				{ id: "1", role: "user", content: "hi", createdAt: Date.now() },
			],
			llmConfig,
			expertRoleId: "director",
			identityPrompt: getIdentityPrompt("en"),
			workRules: getWorkRules("en"),
			customLayers: getGamePromptLayers("en"),
			tools: ToolRegistry.getDefinitions(),
			locale: "en",
		})) {
			events.push(event);
		}

		expect(capturedToolNames).toContain("ping");
		expect(capturedToolNames).toContain(SWITCH_ROLE_TOOL_NAME);
		expect(
			events.some((e) => e.type === "status" && e.status === "thinking"),
		).toBe(true);
		const text = events
			.filter((e) => e.type === "text_delta")
			.map((e) => e.content)
			.join("");
		expect(text).toBe("Hello RimeCraft");
		expect(events.some((e) => e.type === "message_end")).toBe(true);
	});
});
