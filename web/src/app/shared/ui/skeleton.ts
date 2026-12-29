import { Component, computed, input } from '@angular/core';

/** Lista carregando pela primeira vez: linhas no formato do que vem, para não parecer vazia nem pular quando chega. */
@Component({
    selector: 'g-skeleton',
    template: `
        @for (w of widths(); track $index) {
            <div class="item">
                <i class="skel cat-ico"></i>
                <div class="grow"><i class="skel" [style.width.%]="w"></i><i class="skel" [style.width.%]="w * 0.6"></i></div>
                <i class="skel" style="width:4.5rem"></i>
            </div>
        }
    `,
    host: { class: 'list', role: 'status', 'aria-label': 'Carregando' },
})
export class Skeleton {
    rows = input(5);
    widths = computed(() => Array.from({ length: this.rows() }, (_, i) => [62, 45, 70, 52, 58][i % 5]));
}
