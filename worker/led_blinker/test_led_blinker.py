"""Independent checks of the default blinker. No project Python is imported."""
import random

import cocotb
from cocotb.clock import Clock
from cocotb.triggers import FallingEdge, RisingEdge, ReadOnly


async def exercise(dut, inputs):
    dut.rst_n.value = 0
    dut.enable.value = 1
    Clock(dut.clk, 10, unit="ns").start(start_high=False)
    ticks = 0
    for cycle, (reset_n, enable) in enumerate([(0, 1), *inputs], 1):
        dut.rst_n.value = reset_n
        dut.enable.value = enable
        await RisingEdge(dut.clk)
        ticks = ticks + enable if reset_n else 0
        await ReadOnly()
        expected = (ticks // 4) % 2
        got = str(dut.led.value)
        assert got == str(expected), (
            f"cycle {cycle}, rst_n={reset_n}, enable={enable}, ticks={ticks}, "
            f"led={got}, expected {expected}")
        await FallingEdge(dut.clk)


@cocotb.test()
async def exact_timing(dut):
    await exercise(dut, [(1, 1)] * 24)


@cocotb.test()
async def pause_resume_reset(dut):
    run, hold = (1, 1), (1, 0)
    await exercise(dut, [run]*3 + [hold]*3 + [run] + [hold]*2 + [run]*4
                   + [run]*5 + [(0, 0)] + [run]*6 + [(0, 1)] + [run]*8)


@cocotb.test()
async def varied_enable(dut):
    rng = random.Random(712)
    inputs = [(int(rng.randrange(16) != 0), rng.randrange(2)) for _ in range(160)]
    # Preserve the original prefix, then check a long run without another reset.
    inputs.append((0, 0))
    inputs.extend((1, rng.randrange(2)) for _ in range(4096))
    await exercise(dut, inputs)
