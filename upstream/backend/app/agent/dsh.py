"""Translate the Clew model boundary to the DSH host-owned model service."""
from __future__ import annotations

import json

import httpx

from app.agent.runtime import AgentRuntime, agent_error
from app.agent.store import AgentStore


class DshModelClient:
    def __init__(self, url: str, token: str):
        self.url = url
        self.http = httpx.AsyncClient(
            headers={"X-Clew-Session": token},
            timeout=httpx.Timeout(240, connect=5),
            trust_env=False,
        )

    async def list_models(self) -> list[dict]:
        response = await self.http.get(f"{self.url}/models")
        response.raise_for_status()
        return response.json()

    async def stream(self, payload, on_event):
        output = []
        async with self.http.stream("POST", f"{self.url}/generate", json=payload) as response:
            if response.is_error:
                raise agent_error((await response.aread()).decode(errors="replace"))
            async for line in response.aiter_lines():
                if not line:
                    continue
                event = json.loads(line)
                if event["type"] == "error":
                    raise agent_error(event["message"])
                if event["type"] == "complete":
                    output = event["output"]
                    break
                await on_event(event)
            else:
                raise agent_error("The DeepSeek Harness model stream closed before completion.")
        return {"output": output}


class DshRuntime(AgentRuntime):
    def __init__(self, settings, repository):
        self.settings = settings
        self.repository = repository
        self.store = AgentStore(repository)
        self.store.recover_interrupted()
        self.client = DshModelClient(settings.dsh_model_url, settings.desktop_token)
        self.runs = {}
        import asyncio
        self.wake = asyncio.Event()

    async def account(self, locale="en"):
        try:
            models, error = await self.models(), None
            if not models:
                error = "请先在 DeepSeek Harness 中配置模型。" if locale == "zh-CN" else "Configure a model in DeepSeek Harness."
        except httpx.HTTPError:
            models, error = [], "无法读取 DeepSeek Harness 模型。" if locale == "zh-CN" else "Could not load DeepSeek Harness models."
        return dict(connected=True, authenticated=True, sharing=True, can_disconnect=False,
                    account=None, login=None, error=error, models=models)

    async def _select_model(self, requested):
        models = await self.models()
        if not models:
            raise agent_error("Configure a model in DeepSeek Harness.")
        selected = requested or self.repository.current().workspace.config.default_model
        if selected is None:
            return models[0]["model"]
        if any(model["model"] == selected for model in models):
            return selected
        raise agent_error(f"The selected model is unavailable in DeepSeek Harness: {selected}")

    async def close_client(self):
        await self.client.http.aclose()
