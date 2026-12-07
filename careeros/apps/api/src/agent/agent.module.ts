import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CvModule } from '../cv/cv.module';
import { DiscoveryModule } from '../discovery/discovery.module';
import { DiscoveryService } from '../discovery/discovery.service';
import { JobsModule } from '../jobs/jobs.module';
import { AgentController } from './agent.controller';
import { AgentProcessor } from './agent.processor';
import { AgentService } from './agent.service';
import { AGENT_QUEUE, DISCOVERY_RUNNER } from './steps';

@Module({
  imports: [BullModule.registerQueue({ name: AGENT_QUEUE }), JobsModule, DiscoveryModule, CvModule],
  controllers: [AgentController],
  providers: [AgentService, AgentProcessor, { provide: DISCOVERY_RUNNER, useExisting: DiscoveryService }],
  exports: [AgentService],
})
export class AgentModule {}
