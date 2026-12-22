---
name: learned-show-a-new-villager-building-field-in-th-74419596
description: Show a new villager/building field in the inspector (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Show a new villager/building field in the inspector

Inspector fields are two halves. (1) Data: src/worker/agent-detail.ts builds VillagerAgentDetail / BuildingAgentDetail (villagerAgent(id), buildingAgent(id)). Add the field to the interface and fill it there, not in the UI. (2) Render: src/ui/inspector.ts inspectorHtml() turns the detail into HTML. Add the row there, escaping any text. Edit both in one change, then add a test in tests/ui-layout.test.ts that fails before the change (assert the label and value appear). Check the field is set for both living and dead villagers if the code has a death path (see deathTick/lifeHistory). Run `wololo verify` before `wololo gate`. Pitfall: villager ids are genealogy ids (see select-ids-vs-render-ids memory), so look up by the id the selection carries.
