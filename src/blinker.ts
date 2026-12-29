// Scripted fixtures only. Live agents receive the specification, never these solutions.
export const blinker = `module led_blinker #(parameter integer HALF_PERIOD = 4) (
    input logic clk, rst_n, enable,
    output logic led
);
    localparam integer W = HALF_PERIOD == 1 ? 1 : $clog2(HALF_PERIOD);
    logic [W-1:0] count;
    always_ff @(posedge clk) begin
        if (!rst_n) begin
            led <= 0;
            count <= 0;
        end else if (enable) begin
            if (count == HALF_PERIOD - 1) begin
                led <= ~led;
                count <= 0;
            end else count <= count + 1'b1;
        end
    end
endmodule
`
export const brokenBlinker = blinker.replace('else if (enable)', "else if (1'b1)")
export const blinkBench = `module tb_led_blinker;
    logic clk = 0, rst_n = 0, enable = 0;
    wire a, b, c;
    integer ticks = 0;
    led_blinker #(.HALF_PERIOD(1)) fast (clk, rst_n, enable, a);
    led_blinker #(.HALF_PERIOD(3)) odd (clk, rst_n, enable, b);
    led_blinker normal (clk, rst_n, enable, c);
    always #5 clk = ~clk;
    task automatic tick(input bit n, input bit en);
        rst_n = n;
        enable = en;
        @(posedge clk);
        #1;
        ticks = n ? ticks + en : 0;
        if (a !== ticks % 2 || b !== (ticks / 3) % 2 || c !== (ticks / 4) % 2)
            $fatal(1, "LED mismatch at enabled tick %0d", ticks);
    endtask
    initial begin
        tick(0, 1);
        repeat (3) tick(1, 1);
        repeat (2) tick(1, 0);
        tick(1, 1);
        repeat (3) tick(1, 0);
        tick(0, 0);
        repeat (17) tick(1, 1);
        $display("PASS");
        $finish;
    end
endmodule
`
export const svFence = (s: string) => '```systemverilog\n' + s.trim() + '\n```'
