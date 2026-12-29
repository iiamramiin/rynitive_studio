# LED Blinker

Design one synthesizable SystemVerilog module `led_blinker` with inputs `clk`, `rst_n`, `enable` and output `led`. Integer parameter `HALF_PERIOD` defaults to 4 and supports positive values including 1. On each rising clock edge a low synchronous reset clears the count and turns the LED off, even when paused. Toggle after exactly HALF_PERIOD enabled edges. Hold both count and LED while disabled. Use one clock.
