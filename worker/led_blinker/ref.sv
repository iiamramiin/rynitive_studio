module led_blinker #(parameter integer HALF_PERIOD = 4) (
    input logic clk, rst_n, enable,
    output logic led
);
    localparam integer W = $clog2(2 * HALF_PERIOD);
    logic [W-1:0] phase;
    always_ff @(posedge clk) begin
        if (!rst_n) phase <= 0;
        else if (enable) begin
            if (phase == 2 * HALF_PERIOD - 1) phase <= 0;
            else phase <= phase + 1'b1;
        end
    end
    assign led = phase >= HALF_PERIOD;
endmodule
